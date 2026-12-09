import Spinner from '@/components/shared/spinner'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card'
import { resolveModuleView } from '@/lib/business-modules'
import { myModulesQueryOptions } from '@/services/api-modules'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'

// 数据大厅:普通用户登录后的落地页,与数据库状态无关。
// 入口列表由服务端 /api/me/modules 计算(已按角色过滤),本页只负责渲染;
// 前端不持有全量模块清单,也不做"全量减授权"的减法。
export default function CenterPage() {
  const {
    data: modules,
    isPending,
    isError,
    refetch
  } = useQuery(myModulesQueryOptions)

  return (
    <main className='mx-auto flex w-full max-w-5xl flex-col items-center gap-y-8 px-4 py-8'>
      <h1 className='text-3xl font-bold'>数据大厅</h1>
      <p className='text-muted-foreground text-center text-sm'>
        欢迎回来,请选择要使用的功能。
      </p>

      {isPending && <Spinner />}

      {isError && (
        <div className='flex flex-col items-center gap-3'>
          <p className='text-muted-foreground text-sm'>
            模块入口加载失败,请稍后重试。
          </p>
          <Button variant='outline' onClick={() => void refetch()}>
            重试
          </Button>
        </div>
      )}

      {!isPending && !isError && modules?.length === 0 && (
        <p className='text-muted-foreground text-sm'>
          当前账号还没有可用的功能模块,请联系管理员。
        </p>
      )}

      <div className='grid w-full grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3'>
        {modules?.map((item) => {
          const view = resolveModuleView(item.key)
          if (!view) {
            console.warn(`模块 ${item.key} 缺少前端视图映射,已跳过渲染`)
            return null
          }

          const Icon = view.Icon
          return (
            <Link
              key={item.key}
              to={view.to}
              className='group focus:outline-hidden'>
              <Card className='hover:border-foreground/30 group-focus-visible:ring-ring h-full transition group-focus-visible:ring-2 group-focus-visible:ring-offset-2 hover:-translate-y-0.5 hover:shadow-md'>
                <CardHeader>
                  <Icon className='size-6' />
                  <CardTitle className='text-base'>{item.title}</CardTitle>
                  <CardDescription>{item.description}</CardDescription>
                </CardHeader>
              </Card>
            </Link>
          )
        })}
      </div>
    </main>
  )
}
