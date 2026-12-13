// Tab navigation cannot carry a query in App / WeChat. This one-use intent
// stores only a panel name, never a child's answers or identifier.
let next: 'learned' | 'units' | undefined;
export function requestSection(panel: 'learned' | 'units') { next = panel; }
export function takeSection() { const panel = next; next = undefined; return panel; }
export function returnToReview() {
  requestSection('learned');
  uni.switchTab({ url: '/pages/home/index', fail: () => { next = undefined; } });
}
