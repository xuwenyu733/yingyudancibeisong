import { onBeforeUnmount, onMounted, type Ref } from 'vue';

// Uni's H5 input renders a wrapper around the node that receives focus.
export function useH5InputLabels(root: Ref<unknown>, ids: readonly string[]) {
  let observer: MutationObserver | undefined;
  let removeClick: (() => void) | undefined;
  onMounted(() => {
    const value = root.value as { $el?: unknown } | HTMLElement | null;
    const element = value instanceof HTMLElement ? value : value?.$el;
    if (!(element instanceof HTMLElement)) return;
    const container: HTMLElement = element;
    const apply = () => {
      for (const id of ids) {
        const wrapper = container.querySelector<HTMLElement>('[id="' + id + '"]');
        const input = wrapper instanceof HTMLInputElement ? wrapper : wrapper?.querySelector('input');
        if (!wrapper || !input || input === wrapper) continue;
        if (!input.id) input.id = id + '-native';
        const label = container.querySelector<HTMLElement>('[data-native-input-label="' + id + '"]');
        if (label) {
          if (!label.id) label.id = id + '-label';
          if (input.getAttribute('aria-labelledby') !== label.id) input.setAttribute('aria-labelledby',label.id);
        }
        for (const attribute of ['aria-label','aria-describedby','aria-description'] as const) {
          const text = wrapper.getAttribute(attribute);
          if (text && input.getAttribute(attribute) !== text) input.setAttribute(attribute,text);
        }
      }
    };
    function focusInput(event: MouseEvent) {
      const target = event.target instanceof Element && event.target.closest<HTMLElement>('[data-native-input-label]');
      if (!target) return;
      const id = target.dataset.nativeInputLabel;
      if (id && ids.includes(id) && container.contains(target)) {
        container.querySelector<HTMLInputElement>('[id="' + id + '"] input')?.focus();
      }
    }
    container.addEventListener('click', focusInput);
    removeClick = () => container.removeEventListener('click',focusInput);
    apply();
    observer = new MutationObserver(apply);
    observer.observe(container,{subtree:true,childList:true,attributes:true,
      attributeFilter:['aria-label','aria-describedby','aria-description']});
  });
  onBeforeUnmount(() => { observer?.disconnect(); removeClick?.(); });
}
