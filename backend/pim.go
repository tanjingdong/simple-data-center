package main

import (
	"fmt"
	"log"
	"os"
	"strings"

	"github.com/pocketbase/pocketbase/core"
	"github.com/pocketbase/pocketbase/tools/security"
)

// encPrefix 是密文的前缀标记,用于加解密幂等判断(已加密的值不再重复加密)。
const encPrefix = "enc:"

// pimEncryptionKey 返回 PIM_ENC_KEY 环境变量的值(须为 32 字符的 AES-256 密钥)。
// 未设置时返回空字符串,表示不加密。
func pimEncryptionKey() string {
	return os.Getenv("PIM_ENC_KEY")
}

// encryptIdCard 对身份证号执行 AES-256-GCM 加密:
//   - 值为空或已带 enc: 前缀时原样返回(幂等);
//   - 密钥未设置时原样返回(不加密,setupPimHooks 启动时有警告日志);
//   - 加密成功返回 "enc:" + base64 密文;加密失败时原样返回并记录日志。
func encryptIdCard(value string) string {
	if value == "" || strings.HasPrefix(value, encPrefix) {
		return value
	}

	key := pimEncryptionKey()
	if key == "" {
		return value
	}

	encrypted, err := security.Encrypt([]byte(value), key)
	if err != nil {
		log.Printf("警告:persons.id_card 加密失败(该值以明文入库):%v", err)
		return value
	}

	return encPrefix + encrypted
}

// decryptIdCard 解密带 enc: 前缀的密文;
// 空值、无前缀值、密钥缺失或解密失败时原样返回(容忍历史明文与脏数据)。
func decryptIdCard(value string) string {
	if value == "" || !strings.HasPrefix(value, encPrefix) {
		return value
	}

	key := pimEncryptionKey()
	if key == "" {
		return value
	}

	cipherText := strings.TrimPrefix(value, encPrefix)
	// 密文过短(不足 12 字节 GCM nonce 的 base64 长度)时无法解密,原样返回,
	// 避免 security.Decrypt 内部切片越界 panic
	if len(cipherText) < 16 {
		return value
	}

	decrypted, err := security.Decrypt(cipherText, key)
	if err != nil {
		return value
	}

	return string(decrypted)
}

// personSearchText 构造人员聚合检索列:姓名两形态(姓+名 / 名+空格+姓)+ 昵称。
// 无分隔符直接拼接(宁多召回,接受跨字段交界误命中),字段留空即跳过。
// 手机号不进聚合列(检索侧单独分支);单位与职务改由 events 承载,
// 不再进聚合列——否则人员行无法随事件变更保持同步。
func personSearchText(lastName, firstName, nickname string) string {
	return lastName + firstName +
		firstName + " " + lastName +
		nickname
}

// syncPersonSearchText 按聚合口径重算并覆盖 search_text(所有写路径共用),
// 返回算出的值供回填做幂等比对。
func syncPersonSearchText(record *core.Record) string {
	want := personSearchText(
		record.GetString("last_name"),
		record.GetString("first_name"),
		record.GetString("nickname"),
	)
	record.Set("search_text", want)
	return want
}

// syncPersonSearchTexts 全量回填存量数据的聚合检索列(幂等,跳过已正确的值)。
// 先用 filter 探测字段存在:老库未导入新 schema 时 search_text 是未知字段,
// 直接查会报错;此时打警告并跳过,避免对未知字段盲 Save 触发无谓更新。
func (app *application) syncPersonSearchTexts(base core.App) {
	if _, err := base.FindRecordsByFilter("persons", "search_text != ''", "", 1, 1); err != nil {
		log.Printf("提示:persons 集合缺少 search_text 字段,聚合检索未启用;请先在管理后台导入最新 pb_schema.json:%v", err)
		return
	}
	records, err := base.FindAllRecords("persons")
	if err != nil {
		log.Printf("persons 聚合列回填查询失败:%v", err)
		return
	}
	// 先比对再 Set:算出值与现值相同时一个 Set 都不发,重复启动零写入、不污染 updated。
	// 单条保存失败(如存量 trust_level 越界被钩子拒绝)只记日志并继续:
	// 提前 return 会让后面的行永远留空,重名检测对它们失效。
	updated, failed := 0, 0
	for _, rec := range records {
		want := personSearchText(
			rec.GetString("last_name"),
			rec.GetString("first_name"),
			rec.GetString("nickname"),
		)
		if rec.GetString("search_text") == want {
			continue
		}
		rec.Set("search_text", want)
		if err := base.Save(rec); err != nil {
			failed++
			log.Printf("persons 聚合列回填保存失败(id=%s),跳过该行继续:%v", rec.Id, err)
			continue
		}
		updated++
	}
	if failed > 0 {
		log.Printf("persons 聚合列回填完成:更新 %d 条,失败 %d 条(失败行保留原值,下次启动重试;共 %d 条)",
			updated, failed, len(records))
	}
}

// syncOrganizationSearchText 按聚合口径重算组织检索列:trim 后的名称。
// 先探测字段是否存在:老库未导入新 schema 时 search_text 是未知字段,
// 盲 Set 会让新建/编辑组织因未知字段保存失败,此时静默跳过。
func syncOrganizationSearchText(record *core.Record) {
	if record.Collection().Fields.GetByName("search_text") == nil {
		return
	}
	record.Set("search_text", strings.TrimSpace(record.GetString("name")))
}

// syncOrganizationSearchTexts 全量回填存量组织的检索列(幂等,跳过已正确的值)。
// 探测字段缺失时打警告并跳过,与 persons 的既有做法一致。
func (app *application) syncOrganizationSearchTexts(base core.App) {
	if _, err := base.FindRecordsByFilter("organizations", "search_text != ''", "", 1, 1); err != nil {
		log.Printf("提示:organizations 集合缺少 search_text 字段,组织检索未启用;请先在管理后台导入最新 pb_schema.json:%v", err)
		return
	}
	records, err := base.FindAllRecords("organizations")
	if err != nil {
		log.Printf("organizations 检索列回填查询失败:%v", err)
		return
	}
	// 先比对再 Set:算出值与现值相同时一个 Set 都不发,重复启动零写入、不污染 updated。
	// 单条保存失败(如存量 importance_level 越界被钩子拒绝)只记日志并继续:
	// 提前 return 会让后面的行永远留空,组织重名检测对它们失效。
	updated, failed := 0, 0
	for _, rec := range records {
		want := strings.TrimSpace(rec.GetString("name"))
		if rec.GetString("search_text") == want {
			continue
		}
		rec.Set("search_text", want)
		if err := base.Save(rec); err != nil {
			failed++
			log.Printf("organizations 检索列回填保存失败(id=%s),跳过该行继续:%v", rec.Id, err)
			continue
		}
		updated++
	}
	if failed > 0 {
		log.Printf("organizations 检索列回填完成:更新 %d 条,失败 %d 条(失败行保留原值,下次启动重试;共 %d 条)",
			updated, failed, len(records))
	}
}

// validateRating 校验 1-5 评级值;0(未设置)与越界值均视为无效。
func validateRating(v int, fieldName string) error {
	if v < 1 || v > 5 {
		return fmt.Errorf("%s 必须为 1-5 的整数(当前值: %d)", fieldName, v)
	}
	return nil
}

// setupPimHooks 注册 PIM 数据层的钩子:
//  1. persons 记录保存前对 id_card 加密,并重算聚合检索列 search_text
//     (OnModelCreate/OnModelUpdate 在校验前触发);
//  2. persons 记录响应序列化前对 id_card 解密(OnRecordEnrich,覆盖列表/详情/expand/管理后台);
//  3. organizations 记录保存前校验评级并写入 search_text(trim 后的名称);
//  4. 服务启动时全量回填 persons/organizations 存量数据的 search_text。
//
// 单位归属与职务已改由 events 承载,因此不再有组织改名/删除时的人员级联钩子。
func (app *application) setupPimHooks() {
	app.pb.OnModelCreate("persons").BindFunc(func(e *core.ModelEvent) error {
		record := e.Model.(*core.Record)
		if err := validateRating(record.GetInt("trust_level"), "trust_level"); err != nil {
			return err
		}
		record.Set("id_card", encryptIdCard(record.GetString("id_card")))
		syncPersonSearchText(record)
		return e.Next()
	})

	app.pb.OnModelUpdate("persons").BindFunc(func(e *core.ModelEvent) error {
		record := e.Model.(*core.Record)
		if err := validateRating(record.GetInt("trust_level"), "trust_level"); err != nil {
			return err
		}
		record.Set("id_card", encryptIdCard(record.GetString("id_card")))
		syncPersonSearchText(record)
		return e.Next()
	})

	app.pb.OnRecordEnrich("persons").BindFunc(func(e *core.RecordEnrichEvent) error {
		e.Record.Set("id_card", decryptIdCard(e.Record.GetString("id_card")))
		return e.Next()
	})

	// organizations 的 importance_level 必须为 1-5;0(未设置)与越界值均拒绝。
	app.pb.OnModelCreate("organizations").BindFunc(func(e *core.ModelEvent) error {
		record := e.Model.(*core.Record)
		if err := validateRating(record.GetInt("importance_level"), "importance_level"); err != nil {
			return err
		}
		syncOrganizationSearchText(record)
		return e.Next()
	})

	app.pb.OnModelUpdate("organizations").BindFunc(func(e *core.ModelEvent) error {
		record := e.Model.(*core.Record)
		if err := validateRating(record.GetInt("importance_level"), "importance_level"); err != nil {
			return err
		}
		syncOrganizationSearchText(record)
		return e.Next()
	})

	// 服务启动时全量回填存量数据的聚合检索列(幂等;老库缺字段时只警告并跳过)
	app.pb.OnServe().BindFunc(func(e *core.ServeEvent) error {
		app.syncPersonSearchTexts(e.App)
		app.syncOrganizationSearchTexts(e.App)
		return e.Next()
	})

	if key := pimEncryptionKey(); key == "" {
		log.Printf("警告:PIM_ENC_KEY 未设置,persons.id_card 将以明文存储(生产环境请设置 32 字符密钥)")
	} else if len(key) != 32 {
		log.Printf("警告:PIM_ENC_KEY 长度应为 32 字符(当前 %d),否则加密将失败(值以明文入库)或降级为 AES-128/192", len(key))
	}
}
