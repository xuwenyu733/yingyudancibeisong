export function returnToTasks(origin: 'tasks' | 'partner', fail?: () => void) {
  const pages = getCurrentPages();
  const previous = pages[pages.length - 2];
  const path = origin === 'tasks' ? 'pages/pet/tasks' : 'pages/pet/index';
  const fallback = () => {
    if (origin === 'tasks') uni.redirectTo({ url: '/' + path, fail });
    else uni.switchTab({ url: '/' + path, fail });
  };
  if (previous?.route === path) uni.navigateBack({ fail: fallback });
  else fallback();
}
