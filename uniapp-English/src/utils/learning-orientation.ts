/** Keep the active learning page mounted while a phone is held sideways. */
export function installLearningOrientation() {
  if (document.querySelector(".learning-portrait-guard")) return;
  const guard = document.createElement("section");
  guard.className = "learning-portrait-guard";
  guard.hidden = true;
  guard.tabIndex = -1;
  guard.setAttribute("role", "status");
  const title = document.createElement("strong");
  title.textContent = "请将设备转回竖屏";
  const hint = document.createElement("span");
  hint.textContent = "转回后就能继续学习，当前页面会保留。";
  guard.append(title, hint);
  document.body.append(guard);
  const landscape = matchMedia("(orientation: landscape) and (pointer: coarse)");
  let priorFocus: HTMLElement | null = null;
  function refresh() {
    const room = location.hash.split("?")[0] === "#/pages/room/index";
    const keyboard = document.activeElement?.matches("input, textarea") && screen.orientation?.type?.startsWith("portrait");
    const block = landscape.matches && !room && !keyboard;
    const app = document.getElementById("app");
    if (!app || block === !guard.hidden) return;
    if (block) {
      priorFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      guard.hidden = false;
      guard.focus({ preventScroll: true });
      app.setAttribute("inert", "");
      app.setAttribute("aria-hidden", "true");
    } else {
      app.removeAttribute("inert");
      app.removeAttribute("aria-hidden");
      guard.hidden = true;
      if (priorFocus?.isConnected) priorFocus.focus({ preventScroll: true });
    }
    document.documentElement.classList.toggle("learning-portrait-paused", block);
  }
  landscape.addEventListener("change", refresh);
  for (const event of ["resize","hashchange","popstate","learning-route-change"]) window.addEventListener(event, refresh);
  refresh();
}
