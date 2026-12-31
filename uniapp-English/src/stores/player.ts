import { computed, ref } from "vue";
import { defineStore } from "pinia";
import {
  buyShopItem,
  equipInventoryItem,
  fetchInventory,
  fetchShop,
  fetchWallet,
} from "../api";
import type { ShopGoods } from "../types/api";
import { ApiResponseError } from "../api/http";
import { errorMessage } from "../utils/format";
import { capturePracticeProfile, practiceAccountScope, practiceProfileIsCurrent, selectedPracticeChild } from "../utils/practice-storage";

const MIRROR_KEY = "word-quest-player-mirror-v2:";
const PENDING_KEY = "word-quest-room-pending-v1";

export function playerProfileScope() {
  const account = practiceAccountScope();
  return account ? account + ':' + selectedPracticeChild() : '';
}

interface PendingLearning {
  eventId: string;
  learned: number;
  reviewed: number;
  activeSeconds?: number;
  checkIn?: boolean;
  estimatedPoints: number;
  createdAt: number;
}

function readPending(): PendingLearning[] {
  try {
    const raw = uni.getStorageSync(PENDING_KEY);
    if (!raw) return [];
    const data = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(data?.events) ? data.events : [];
  } catch {
    return [];
  }
}

function writePending(events: PendingLearning[]) {
  try {
    uni.setStorageSync(PENDING_KEY, JSON.stringify({ events, updatedAt: Date.now() }));
    return true;
  } catch { return false; }
}

/**
 * 服务端钱包为真相；本地 mirror 方便展示。
 * pending 仍给学习小屋 creditLearning 用（同 eventId 幂等）。
 */
export const usePlayerStore = defineStore("player", () => {
  const points = ref(0);
  const walletStatus = ref<"checking" | "unconfirmed" | "ready">("unconfirmed");
  const balanceCheckedAt = ref(0);
  const lastEarned = ref(0);
  const inventory = ref<ShopGoods[]>([]);
  const shopItems = ref<ShopGoods[]>([]);
  const activeChild = ref("");
  let hydrated = '';
  let profileGeneration = 0;
  let walletRequest = 0;
  const queueRevision = ref(0);
  const pendingCount = computed(() => {
    void queueRevision.value;
    return pendingFor(activeChild.value).length;
  });
  function pendingFor(childId: string) {
    if (!childId) return [];
    return readPending().filter(event => typeof event?.eventId === "string" && event.eventId.startsWith("study:"+childId+":"));
  }
  const ownedItems = computed(() => inventory.value);
  const equippedOutfitId = computed(
    () =>
      inventory.value.find((item) => item.category === "outfit" && item.equipped)
        ?.id || "",
  );

  function hydrate() {
    const scope = playerProfileScope();
    if (hydrated === scope) return;
    hydrated = scope;
    profileGeneration++;
    walletStatus.value = "unconfirmed";
    balanceCheckedAt.value = 0;
    points.value = 0;
    lastEarned.value = 0;
    inventory.value = [];
    shopItems.value = [];
    activeChild.value = scope ? selectedPracticeChild() : '';
    if (!activeChild.value) return;
    try {
      const raw = uni.getStorageSync(MIRROR_KEY + scope);
      if (!raw) return;
      const data = typeof raw === "string" ? JSON.parse(raw) : raw;
      points.value = Number(data.points) || 0;
      if (Number.isSafeInteger(data.points) && data.points >= 0 &&
          Number.isSafeInteger(data.checkedAt) && data.checkedAt > 0 && data.checkedAt <= Date.now()) {
        balanceCheckedAt.value = data.checkedAt;
      }
      lastEarned.value = Number(data.lastEarned) || 0;
    } catch {
      /* ignore */
    }
  }

  function profileRequest() {
    hydrate();
    const generation = profileGeneration;
    const profile = capturePracticeProfile();
    return () => profileGeneration === generation && practiceProfileIsCurrent(profile);
  }

  function persistMirror() {
    if (!hydrated || !selectedPracticeChild()) return;
    try {
      uni.setStorageSync(MIRROR_KEY + hydrated, JSON.stringify({
        points: points.value, lastEarned: lastEarned.value, checkedAt: balanceCheckedAt.value,
      }));
    } catch { /* The confirmed API balance remains visible when local storage is full. */ }
  }

  function setBalance(balance: number, earned = 0) {
    if (!Number.isSafeInteger(balance) || balance < 0) return;
    // A wallet read started before this receipt may still be in flight.
    ++walletRequest;
    hydrate();
    walletStatus.value = "ready";
    balanceCheckedAt.value = Date.now();
    points.value = balance;
    if (earned > 0) lastEarned.value = earned;
    persistMirror();
  }

  /** 闯关 API 已发币后：同步余额 + 给房间排队同 eventId */
  function applySessionReward(payload: {
    earnedPoints: number;
    balance?: number;
    eventId?: string;
    learned?: number;
    reviewed?: number;
    activeSeconds?: number;
    childId?: string;
  }) {
    const earned = Math.max(0, Math.floor(payload.earnedPoints || 0));
    if (payload.balance != null && (!payload.childId || payload.childId === selectedPracticeChild())) {
      setBalance(payload.balance, earned);
    }
    if (earned <= 0 || !payload.eventId) return earned;

    const events = readPending();
    if (!events.some((item) => item.eventId === payload.eventId)) {
      events.push({
        eventId: payload.eventId,
        learned: payload.learned || 0,
        reviewed: payload.reviewed || 0,
        activeSeconds: payload.activeSeconds,
        estimatedPoints: earned,
        createdAt: Date.now(),
      });
      if (writePending(events)) queueRevision.value++;
    }
    return earned;
  }

  async function refreshWallet() {
    const serial = ++walletRequest;
    const current = profileRequest();
    walletStatus.value = "checking";
    try {
      const wallet = await fetchWallet();
      if (serial !== walletRequest || !current()) return wallet;
      if (selectedPracticeChild() && selectedPracticeChild() !== wallet.childId) return wallet;
      activeChild.value = wallet.childId;
      setBalance(wallet.balance);
      return wallet;
    } finally {
      // A newer task receipt or another profile may already own the visible balance.
      if (serial === walletRequest && walletStatus.value === "checking") {
        walletStatus.value = "unconfirmed";
      }
    }
  }

  async function refreshShop() {
    const current = profileRequest();
    const result = await fetchShop();
    if (!current()) return result;
    shopItems.value = result.items;
    setBalance(result.balance);
    return result;
  }

  async function refreshInventory() {
    const current = profileRequest();
    const result = await fetchInventory();
    if (!current()) return result;
    inventory.value = result.items;
    setBalance(result.balance);
    return result;
  }

  function owns(itemId: string) {
    return inventory.value.some((item) => item.id === itemId);
  }

  async function redeem(item: { id: string; name: string; price: number }) {
    const current = profileRequest();
    try {
      const result = await buyShopItem(item.id, item.price);
      if (!current()) return { ok:true, message:"原档案的兑换已完成" };
      setBalance(result.balance);
      // A confirmed receipt is final even when a subsequent list refresh fails.
      shopItems.value = shopItems.value.map(row => row.id === item.id ? { ...row, owned: true } : row);
      try {
        await refreshInventory();
        if (current()) await refreshShop();
      } catch {
        return { ok: true, message: "物品已在背包，列表暂未刷新，请稍后查看。" };
      }
      if (result.alreadyOwned) {
        return { ok: true, message: "已经拥有啦" };
      }
      return {
        ok: true,
        message: item.price > 0 ? `兑换成功 · 剩余 ${result.balance}` :
          result.item?.category === "outfit" ? "已装备" : "已放入背包",
      };
    } catch (error) {
      if (current() && error instanceof ApiResponseError && [404,409].includes(error.status)) {
        try { await refreshShop(); } catch { /* Keep the original rejection visible. */ }
      } else if (current() && (!(error instanceof ApiResponseError) || !error.status || error.status===408 || error.status>=500)) {
        const bag=await refreshInventory().catch(()=>null);
        if(current()){
          const owned=bag?.items.find(row=>row.id===item.id);
          if(owned){
            const equipped=new Map(bag!.items.map(row=>[row.id,row.equipped]));
            shopItems.value=shopItems.value.map(row=>row.id===item.id
              ? {...row,owned:true,equipped:owned.equipped}
              : row.category==='outfit' ? {...row,equipped:equipped.get(row.id)??false} : row);
            return {ok:true,rechecked:true,message:'已核对，「'+item.name+'」已在背包，不必再次兑换。'};
          }
          return {ok:false,rechecked:true,message:'未确认兑换，请先查看背包和积分明细。'};
        }
      }
      return { ok: false, message: errorMessage(error) };
    }
  }

  async function equipOutfit(itemId: string) {
    const current = profileRequest();
    try {
      const result = await equipInventoryItem(itemId);
      if (!current()) return { ok:true, message:"原档案的穿戴已完成" };
      inventory.value = result.items;
      const equipment=new Map(result.items.map(row=>[row.id,row.equipped]));
      shopItems.value=shopItems.value.map(row=>row.category==='outfit'
        ? {...row,equipped:equipment.get(row.id)??false} : row);
      setBalance(result.balance);
      return { ok: true, message: "穿戴成功" };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  }

  async function applyOwnedDecor(itemId: string, enabled = true) {
    const current = profileRequest();
    try {
      const result = await equipInventoryItem(itemId, enabled);
      if (!current()) return { ok:true, message:"原档案的布置已更新" };
      inventory.value = result.items;
      setBalance(result.balance);
      return { ok: true, message: enabled ? "已设置，下次进屋查看效果" : "下次进屋恢复普通灯光" };
    } catch (error) {
      return { ok: false, message: errorMessage(error) };
    }
  }

  function clearPending(acknowledged: Set<string>) {
    if (!writePending(readPending().filter(event => !acknowledged.has(event.eventId)))) return false;
    queueRevision.value++;
    return true;
  }

  return {
    points,
    walletStatus,
    balanceCheckedAt,
    lastEarned,
    inventory,
    shopItems,
    ownedItems,
    equippedOutfitId,
    pendingCount,
    hydrate,
    setBalance,
    applySessionReward,
    refreshWallet,
    refreshShop,
    refreshInventory,
    owns,
    redeem,
    equipOutfit,
    applyOwnedDecor,
    pendingFor,
    clearPending,
  };
});
