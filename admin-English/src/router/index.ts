import { createRouter, createWebHistory } from 'vue-router'
import { useSessionStore } from '../stores/session'

const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: (_to, _from, savedPosition) => savedPosition ?? { top: 0 },
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('../views/LoginView.vue'),
      meta: { public: true },
    },
    {
      path: '/',
      component: () => import('../layouts/AdminLayout.vue'),
      children: [
        { path: '', redirect: '/dashboard' },
        {
          path: 'dashboard',
          name: 'dashboard',
          component: () => import('../views/DashboardView.vue'),
        },
        {
          path: 'catalog',
          name: 'catalog',
          component: () => import('../views/CatalogView.vue'),
        },
        {
          path: 'users',
          name: 'users',
          component: () => import('../views/UsersView.vue'),
        },
        {
          path: 'orders',
          name: 'orders',
          component: () => import('../views/OrdersView.vue'),
        },
        {
          path: 'tasks',
          name: 'tasks',
          component: () => import('../views/TasksView.vue'),
        },
        {
          path: 'shop',
          name: 'shop',
          component: () => import('../views/ShopView.vue'),
        },
        {
          path: 'admins',
          name: 'admins',
          component: () => import('../views/AdminsView.vue'),
          meta: { superOnly: true },
        },
        {
          path: 'audits',
          name: 'audits',
          component: () => import('../views/AuditsView.vue'),
          meta: { superOnly: true },
        },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/dashboard' },
  ],
})

router.beforeEach(async (to) => {
  const session = useSessionStore()
  if (session.isLoggedIn && (!session.user || to.meta.superOnly)) {
    try {
      await session.refreshMe()
    } catch (error) {
      // A failed identity lookup must not grant privileged UI from cached data.
      if (!session.user) {
        session.flash(error instanceof Error ? error.message : '无法确认当前登录，请重试')
        return to.path === '/login' ? true : '/login'
      }
      session.flash('暂时无法确认权限，请稍后重新进入')
      return '/dashboard'
    }
  }
  if (to.meta.public) {
    if (to.query.clear === 'failed') return true
    if (session.isLoggedIn && to.path === '/login') return '/dashboard'
    return true
  }
  if (!session.isLoggedIn) return { path: '/login', query: { next: to.path } }
  const allowed =
    session.user?.role === 'EDITOR'
      ? ['/dashboard', '/catalog']
      : session.user?.role === 'SUPPORT'
        ? ['/dashboard', '/users', '/orders']
        : null
  if (allowed && !allowed.includes(to.path)) {
    session.flash('该岗位无权打开此页面')
    return '/dashboard'
  }
  if (to.meta.superOnly && !session.isSuper) {
    session.flash('当前账号无权限访问该页面')
    return '/dashboard'
  }
  return true
})

export default router

const titles: Record<string, string> = {
  dashboard: '数据看板',
  users: '家长与孩子',
  catalog: '词库管理',
  tasks: '每日任务',
  shop: '积分商城',
  orders: '历史订单',
  audits: '操作审计',
  admins: '系统设置',
  login: '管理员登录',
}
router.afterEach((to) => {
  document.title = (titles[String(to.name)] || '后台') + ' · 单词闯关'
})
