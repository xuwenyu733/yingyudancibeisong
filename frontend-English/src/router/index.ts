import { createRouter, createWebHistory } from 'vue-router'
import ChildView from '../views/ChildView.vue'
import HomeView from '../views/HomeView.vue'
import LoginView from '../views/LoginView.vue'
import ParentView from '../views/ParentView.vue'
import PartnerView from '../views/PartnerView.vue'
import ReportView from '../views/ReportView.vue'
import ResultView from '../views/ResultView.vue'
import StudyView from '../views/StudyView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: LoginView, meta: { public: true, bare: true } },
    { path: '/', redirect: '/home' },
    { path: '/home', component: HomeView },
    { path: '/library', redirect: '/home?section=units' },
    { path: '/wrong', redirect: '/home?section=review' },
    { path: '/partner', component: PartnerView },
    { path: '/partner/tasks', component: () => import('../views/HouseTasksView.vue') },
    { path: '/parent', component: ParentView },
    { path: '/child', component: ChildView },
    { path: '/study', component: StudyView, meta: { bare: true } },
    { path: '/result', component: ResultView, meta: { bare: true } },
    { path: '/member', redirect: '/home' },
    { path: '/report', component: ReportView },
    { path: '/:pathMatch(.*)*', redirect: {path:'/home',query:{oldLink:'1'}} },
  ],
})

router.beforeEach((to) => {
  const token = localStorage.getItem('wq_token')
  const design = typeof to.query.design === 'string' && /^(?:\d{4}|s[0-9a-f]{24})$/.test(to.query.design) ? to.query.design : ''
  if (!token && to.path === '/partner' && design) return { path: '/login', query: { design } }
  if (!to.meta.public && !token) return to.path === '/parent' ? { path: '/login', query: { from: 'parent' } } : '/login'
  if (to.path === '/login' && token) return design ? { path: '/partner', query: { design } } : '/home'
  return true
})

const pageTitles:Record<string,string>={
  '/login':'家庭登录','/child':'创建学习档案','/home':'今日冒险','/partner':'我的伙伴',
  '/parent':'家长中心','/report':'学习周报','/study':'单词练习','/result':'练习结果','/partner/tasks':'任务列表',
}
router.afterEach(to=>{ document.title=(pageTitles[to.path]||'首页')+' - 单词闯关' })
export default router
