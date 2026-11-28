import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { VCARD_QR_MAX_BYTES } from '@/lib/vcard'
import { QRCodeSVG } from 'qrcode.react'
import { useMemo } from 'react'

// 通用 vCard 二维码弹窗:人员详情与组织详情共用,调用方传入已拼好的 vCard 原串。
// 标题、展示名、提示语与超限文案全部由调用方给出(人员/组织措辞不同)。
// UTF-8 编码后按 2953 字节上限(v40 + 纠错级别 L 的 byte 模式容量)判断;
// 超限时只渲染 overLimitText,不渲染二维码;二维码黑块白底固定不反色,
// 白卡片包裹保证深浅主题下均可扫描。
export default function VCardQrDialog({
  title,
  name,
  vcard,
  hint,
  overLimitText,
  onClose
}: {
  title: string
  name: string
  vcard: string
  hint: string
  overLimitText: string
  onClose: () => void
}) {
  // QRCodeSVG 的 value 只接受字符串,qrcode.react 内部按 UTF-8 编码;
  // 这里用同一编码结果判超限,保证校验口径与实际编码字节一致
  const bytes = useMemo(() => new TextEncoder().encode(vcard), [vcard])
  const overLimit = bytes.length > VCARD_QR_MAX_BYTES

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='sm:max-w-sm'>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className='flex flex-col items-center gap-3 py-2'>
          <div className='text-lg font-semibold'>{name}</div>
          {overLimit ? (
            <p className='text-muted-foreground text-sm'>{overLimitText}</p>
          ) : (
            <div className='rounded-xl bg-white p-4'>
              <QRCodeSVG
                value={vcard}
                level='L'
                size={220}
                bgColor='#ffffff'
                fgColor='#000000'
              />
            </div>
          )}
          <p className='text-muted-foreground text-center text-xs'>{hint}</p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
