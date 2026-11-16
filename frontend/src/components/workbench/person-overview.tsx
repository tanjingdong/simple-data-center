import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { positionRows } from '@/lib/position-rows'
import type { PositionSlots } from '@/lib/position-slots'
import type { Person } from '@/schemas/person-schema'
import { TrustStars } from './trust-stars'

// 空值占位符:与列表「单位」列的回落一致(em dash),避免整行消失被误读成「没有这个字段」
const EMPTY_VALUE = '—'

// 字段行恒常渲染:无值时显示淡色占位,使各区块行数稳定、字段可预期
function FieldRow({ label, value }: { label: string; value?: string }) {
  return (
    <div className='flex gap-2 py-1 text-sm'>
      <span className='text-muted-foreground w-20 shrink-0'>{label}</span>
      {value ? (
        <span className='flex-1'>{value}</span>
      ) : (
        <span className='text-muted-foreground flex-1'>{EMPTY_VALUE}</span>
      )}
    </div>
  )
}

// 标签类字段行:逗号分隔值以徽章形式展示(人脉标签/社会标签);
// 没有任何标签时同样占位,不渲染空容器
function BadgeRow({ label, value }: { label: string; value?: string }) {
  const tags = value?.split(',').filter(Boolean) ?? []
  return (
    <div className='flex gap-2 py-1 text-sm'>
      <span className='text-muted-foreground w-20 shrink-0'>{label}</span>
      {tags.length === 0 ? (
        <span className='text-muted-foreground flex-1'>{EMPTY_VALUE}</span>
      ) : (
        <div className='flex flex-1 flex-wrap gap-1'>
          {tags.map((tag) => (
            <span
              key={tag}
              className='bg-muted inline-block rounded px-1.5 py-0.5 text-xs'>
              {tag}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

type SectionRow = {
  label: string
  value?: string
  badge?: boolean
}
type SectionKey = 'personal' | 'contact' | 'social' | 'profile'
type Section = { key: SectionKey; title: string; rows: SectionRow[] }

const sections = (person: Person, positions: PositionSlots): Section[] => [
  {
    key: 'personal',
    title: '个人信息',
    rows: [
      { label: '性别', value: person.gender || undefined },
      { label: '生日', value: person.birthday || undefined },
      { label: '民族', value: person.ethnicity || undefined },
      { label: '血型', value: person.blood_type || undefined },
      { label: '生肖', value: person.zodiac || undefined },
      { label: '籍贯', value: person.native_place || undefined },
      { label: '出生地', value: person.birth_place || undefined },
      { label: '政治面貌', value: person.political_status || undefined },
      // 单位/职务是「并列位次」(见 lib/position-slots.ts),概况只读展示,
      // 固定六行且按「单位1、职务1、单位2、职务2、单位3、职务3」交错排列
      // (顺序的单一事实源见 lib/position-rows.ts);空值同样渲染并显示「—」,不隐藏行。
      // 录入入口在联系人编辑页的「当前任职」,此处不承担录入交互。
      ...positionRows(positions).map((row) => ({
        label: row.label,
        value: row.value || undefined
      })),
      { label: '法人信息', value: person.legal_info || undefined }
    ]
  },
  {
    key: 'contact',
    title: '联系信息',
    rows: [
      { label: '手机号', value: person.mobile || undefined },
      { label: '办公座机', value: person.office_phone || undefined },
      { label: '邮箱', value: person.email || undefined },
      { label: '办公地址', value: person.office_address || undefined },
      { label: '住宅地址', value: person.home_address || undefined }
    ]
  },
  {
    key: 'social',
    title: '人脉信息',
    rows: [
      {
        label: '人脉标签',
        value: person.person_tags || undefined,
        badge: true
      },
      { label: '社会标签', value: person.social_tags || undefined, badge: true }
    ]
  },
  {
    key: 'profile',
    title: '个人档案',
    rows: [
      { label: '兴趣爱好', value: person.interests || undefined },
      { label: '子女信息', value: person.children_info || undefined },
      { label: '禁忌', value: person.taboo || undefined },
      { label: '关注', value: person.concern || undefined }
    ]
  }
]

// 概况卡片:只读展示。单位/职务六行为「任职」事件的并列位次派生值,
// 缺值时显示「—」占位;所有字段行恒常渲染,因此区块不需要「暂无内容」兜底。
export default function PersonOverview({
  person,
  positions
}: {
  person: Person
  // 「任职」事件派生的并列位次(缺省三组空串)
  positions: PositionSlots
}) {
  return (
    <div className='space-y-4'>
      <Card>
        <CardHeader className='pb-2'>
          <CardTitle className='flex items-center gap-2 text-lg'>
            <span>
              {person.last_name}
              {person.first_name}
            </span>
            {person.nickname && (
              <span className='text-muted-foreground text-sm font-normal'>
                ({person.nickname})
              </span>
            )}
            <TrustStars value={person.trust_level} />
          </CardTitle>
        </CardHeader>
      </Card>
      {sections(person, positions).map((section) => (
        <Card key={section.key}>
          <CardHeader className='pb-2'>
            <CardTitle className='text-base'>{section.title}</CardTitle>
          </CardHeader>
          <CardContent className='flex flex-col'>
            {section.rows.map((row) =>
              row.badge ? (
                <BadgeRow key={row.label} label={row.label} value={row.value} />
              ) : (
                <FieldRow key={row.label} label={row.label} value={row.value} />
              )
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
