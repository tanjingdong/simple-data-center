// 列表页列宽:纯前端内存态,拖动结果不做持久化,刷新/重进列表即回到初始列宽。
// 计算与钳制放在这里以便单测;组件只负责把结果写进 <colgroup>。

// 任一列被拖动到的下限:再窄就放不下「单位 / 职务」这类双字标签与徽章
export const COLUMN_MIN_WIDTH = 64

// 勾选列固定宽度,不参与拖动
export const SELECT_COLUMN_WIDTH = 40

export type ColumnKey = 'name' | 'position' | 'tags' | 'contact' | 'trust'

export type ColumnWidths = Record<ColumnKey, number>

// 初始列宽与改动前的视觉比例一致(名称窄、标签/单位宽、评级固定窄)
export const INITIAL_COLUMN_WIDTHS: ColumnWidths = {
  name: 140,
  position: 220,
  tags: 260,
  contact: 170,
  trust: 96
}

// 取整像素并钳到下限:下拉过程里宽度不允许倒挂成负数
export function clampColumnWidth(width: number): number {
  return Math.max(COLUMN_MIN_WIDTH, Math.round(width))
}

// 拖动:在拖动起点快照上叠加位移,只改目标列,返回新对象(不动入参)
export function resizeWidths(
  base: ColumnWidths,
  key: ColumnKey,
  deltaPx: number
): ColumnWidths {
  return { ...base, [key]: clampColumnWidth(base[key] + deltaPx) }
}

// 表格总宽(含固定勾选列)。设为 table 的 width 后,拖动才是像素级精确的;
// 总宽超出容器时由 Table 自带的 overflow-auto 横向滚动。
export function tableWidth(widths: ColumnWidths): number {
  return (
    Object.values(widths).reduce((sum, width) => sum + width, 0) +
    SELECT_COLUMN_WIDTH
  )
}

// 实际布局:容器比自然宽度更宽时,在表格尾部补一个空白列吃下余量,
// 表格始终铺满右栏,而所有列的拖动位移仍与鼠标一一对应(空白列只吸收差值);
// 容器更窄时不给空白列,保持自然宽度交给横向滚动。
export function layoutWidths(
  widths: ColumnWidths,
  containerWidth: number
): { tableWidth: number; spacerWidth: number } {
  const natural = tableWidth(widths)
  if (containerWidth <= natural) {
    return { tableWidth: natural, spacerWidth: 0 }
  }

  return { tableWidth: containerWidth, spacerWidth: containerWidth - natural }
}
