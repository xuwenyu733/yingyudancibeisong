/** Uni's H5 button renders as a custom element, so it needs native-equivalent keyboard behavior. */
export function installLearningControls() {
  const app = document.getElementById("app");
  if (!app) return;
  const button = "uni-button, uni-tabbar .uni-tabbar__item";
  const authors = new WeakMap<HTMLElement, { tab: string | null; disabled: string | null }>();

  function sync(control: HTMLElement) {
    let original = authors.get(control);
    if (!original) {
      original = { tab: control.getAttribute("tabindex"), disabled: control.getAttribute("aria-disabled") };
      authors.set(control, original);
    }
    if (!control.hasAttribute("role")) control.setAttribute("role", "button");
    if (control.matches(".uni-tabbar__item")) {
      control.querySelectorAll("img:not([alt])").forEach(icon => icon.setAttribute("alt", ""));
    }
    const disabled = control.hasAttribute("disabled");
    control.setAttribute("tabindex", disabled ? "-1" : original.tab ?? "0");
    if (disabled) control.setAttribute("aria-disabled", "true");
    else if (original.disabled === null) control.removeAttribute("aria-disabled");
    else control.setAttribute("aria-disabled", original.disabled);
  }

  function install(parent: Element) {
    if (parent instanceof HTMLElement && parent.matches(button)) sync(parent);
    parent.querySelectorAll<HTMLElement>(button).forEach(sync);
    const markNavigation = (nav: Element) => {
      nav.setAttribute("role", "navigation");
      nav.setAttribute("aria-label", "学习导航");
    };
    if (parent.matches("uni-tabbar")) markNavigation(parent);
    parent.querySelectorAll("uni-tabbar").forEach(markNavigation);
  }

  install(app);
  new MutationObserver(mutations => {
    for (const mutation of mutations) {
      if (mutation.type === "attributes") {
        if (mutation.target instanceof HTMLElement && mutation.target.matches(button)) sync(mutation.target);
      } else {
        mutation.addedNodes.forEach(node => { if (node instanceof Element) install(node); });
      }
    }
  }).observe(app, { subtree: true, childList: true, attributeFilter: ["disabled"] });

  let spaceTarget: HTMLElement | null = null;
  app.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.matches(button)) return;
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (target.hasAttribute("disabled") || target.getAttribute("aria-disabled") === "true" || event.repeat) return;
    if (event.key === "Enter") target.click();
    else spaceTarget = target;
  });
  app.addEventListener("keyup", event => {
    if (event.key !== " " || !spaceTarget) return;
    const target = spaceTarget;
    spaceTarget = null;
    if (!event.defaultPrevented && event.target === target && document.activeElement === target
      && !target.hasAttribute("disabled") && target.getAttribute("aria-disabled") !== "true") target.click();
  });
  app.addEventListener("focusout", () => { spaceTarget = null; });
}
