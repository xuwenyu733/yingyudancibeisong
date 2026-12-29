import { BASE_URL as learningBase } from '../api/http';
// #ifdef H5
import { pairWithoutLeaving } from '../api/http';
// #endif
import type { RoomActivity } from './room-lesson';
import { capturePracticeProfile, practiceProfileIsCurrent, requirePracticeProfile, selectedPracticeChild } from './practice-storage';
import { usePlayerStore } from "../stores/player";
import { publicMiniRoomAddress, readGuardianPreference, readRoomTicket, roomApiOrigin, roomResponseMessage, roomSessionStillSelected } from './room-entry-contract';

/** Resolve lazily so H5 on a phone uses the host's LAN address. */
export function resolveRoomBase(): string {
  // #ifdef APP-PLUS
  return "/hybrid/html/room/index.html";
  // #endif
  // #ifdef MP-WEIXIN
  return publicMiniRoomAddress(String(import.meta.env.VITE_ROOM_URL || ''));
  // #endif
  // #ifdef H5
  if (import.meta.env.VITE_PAIRED_LAN === '1') return window.location.origin + '/room/';
  const configured = String(import.meta.env.VITE_ROOM_URL || "");
  if (configured) return configured;
  try {
    const { protocol, hostname } = window.location;
    if (hostname && hostname !== "localhost" && hostname !== "127.0.0.1") {
      return `${protocol}//${hostname}:8899/`;
    }
  } catch { /* Native builds resolve the bundled entry above. */ }
  return "http://127.0.0.1:8899/";
  // #endif
  return "";
}

export const ROOM_URL = resolveRoomBase();
let roomHostSequence = 0;

function buildRoomUrl(childId: string) {
  const player = usePlayerStore();
  const pending = player.pendingFor(childId).slice(0, 20).map((event) => ({
    eventId: event.eventId,
    learned: event.learned,
    reviewed: event.reviewed,
    activeSeconds: event.activeSeconds,
    checkIn: event.checkIn || false,
  }));
  const storageKey = encodeURIComponent("word-quest-room-account-v1");
  const [base] = resolveRoomBase().split("#");
  const join = base.includes("?") ? "&" : "?";
  return {
    url: `${base}${join}host=1&storageKey=${storageKey}`,
    pendingPayload: pending.length ? JSON.stringify(pending) : '',
    pendingIds: pending.map(event => event.eventId),
  };
}

export function roomRuntimeTip() {
  const pending = usePlayerStore().pendingCount;
  // #ifdef APP-PLUS
  return pending
    ? `杏橘狐小屋已打包（v2.42.0）。本次将尝试入账 ${pending} 条闯关奖励。`
    : "杏橘狐学习小屋（v2.42.0）。在房内商店兑换家具 / 扩建 / 装修码。";
  // #endif
  // #ifndef APP-PLUS
  return pending
    ? `H5：${resolveRoomBase()}，待入账 ${pending} 条。请先启动仓鼠屋数据库服务（8899）`
    : `H5 联调 v2.42.0：${resolveRoomBase()}`;
  // #endif
}

function roomApiBase() {
  // #ifdef H5
  if (import.meta.env.VITE_PAIRED_LAN === '1') return window.location.origin;
  // #endif
  const configured = (import.meta.env.VITE_ROOM_API_BASE as string | undefined) || "";
  const detected = roomApiOrigin(resolveRoomBase());
  // #ifdef MP-WEIXIN
  const address = publicMiniRoomAddress(configured || detected || '');
  if (!address) throw new Error("仓鼠屋服务需要配置微信小程序的 HTTPS 业务域名");
  return roomApiOrigin(address);
  // #endif
  const origin = roomApiOrigin(configured || detected || "http://127.0.0.1:8899");
  if (!origin) throw new Error("仓鼠屋服务器地址未正确配置");
  return origin;
}

export function changeRoomChat(data: { username: string; password: string; childId: string; enabled?: boolean; visitsEnabled?: boolean; sharingEnabled?: boolean; clearChat?: boolean; chatCleared?:boolean }) {
  const profile = capturePracticeProfile();
  const { token } = profile.session;
  if (!token) return Promise.reject(new Error("请先登录学习账号，再修改小屋好友设置"));
  return new Promise<{ enabled: boolean; visitsEnabled?: boolean; sharingEnabled?: boolean; clearChat?: boolean; chatCleared?:boolean }>((resolve, reject) => {
    uni.request({
      url: learningBase + "/auth/guardian/room",
      method: "POST", timeout: 8000, data,
      header: { "Content-Type": "application/json", Authorization: "Bearer " + token, "X-Learning-Child": data.childId },
      success(response) {
        const preferences = readGuardianPreference(response.statusCode === 201 ? 200 : response.statusCode, response.data);
        if (preferences) resolve(preferences);
        else reject(new Error(roomResponseMessage(response.data, "无法读取小屋好友设置")));
      },
      fail() { reject(new Error("无法连接仓鼠屋服务器")); },
    });
  }).finally(() => requirePracticeProfile(profile));
}

/** Only the room uses this handoff. Learning tokens never enter an iframe URL. */
export async function buildAuthenticatedRoomUrl(activity?: RoomActivity, design = '', onPage = () => true) {
  const profile = capturePracticeProfile();
  const { token } = profile.session;
  if (!token) throw new Error("请先登录学习账号，再进入仓鼠屋");
  if (!resolveRoomBase()) throw new Error("当前版本尚未配置可用的小屋入口，可以返回继续学习。");
  const roomApi = roomApiBase();
  const selected = profile.childId;
  const changed = () => new Error("档案刚发生切换，请重新打开小屋。");
  type RoomTicket = { ticket:string; childId:string; rewardPending?:boolean };
  const requestTicket = (retried: boolean): Promise<RoomTicket> => new Promise<RoomTicket>((resolve, reject) => {
    uni.request({
      url: roomApi + "/api/v1/room-access/ticket",
      method: "POST", timeout: 10000, data: { childId: selected || undefined },
      header: {"Content-Type":"application/json", Authorization:`Bearer ${token}`},
      success(response) {
        if (!practiceProfileIsCurrent(profile)) { reject(changed()); return; }
        // #ifdef H5
        if (import.meta.env.VITE_PAIRED_LAN === '1' && response.statusCode === 428 && !retried && onPage()) {
          // The gateway refused the request before issuing a ticket. Never
          // resubmit a timeout or issue a new ticket after a page/profile change.
          pairWithoutLeaving().then(ok => {
            if (!ok) throw new Error('还没重新连接。请家长核对电脑上的新配对码，再点重试。');
            if (!onPage() || !practiceProfileIsCurrent(profile)) throw changed();
            return requestTicket(true);
          }).then(resolve, reject);
          return;
        }
        // #endif
        const entry = readRoomTicket(response.statusCode, response.data);
        if (entry) resolve({ ...entry, rewardPending: (response.data as { rewardPending?: unknown })?.rewardPending === true });
        else reject(new Error(roomResponseMessage(response.data, "暂时无法核验小屋身份，请稍后再试")));
      },
      fail() { reject(practiceProfileIsCurrent(profile) ? new Error("无法连接仓鼠屋服务器，请检查网络后重试") : changed()); },
    });
  });
  const entry = await requestTicket(false);
  if (!practiceProfileIsCurrent(profile) || !roomSessionStillSelected({ token, childId: selected }, {
    token: uni.getStorageSync("wq_token"), childId: selectedPracticeChild(),
  }, entry.childId)) throw changed();
  const handoff = buildRoomUrl(entry.childId);
  // Distinguishes native WebView instances. This ID grants no permission.
  const hostId = Date.now().toString(36) + "-" + (++roomHostSequence).toString(36);
  let platform = "";
  // #ifdef MP-WEIXIN
  platform = "&mobileHost=wechat";
  // #endif
  const url = handoff.url + platform + "&roomHostId=" + hostId + (activity ? "&activity=" + encodeURIComponent(activity) : "") + (design ? "&design=" + encodeURIComponent(design) : "") + "&roomApi=" + encodeURIComponent(roomApi) + "#roomTicket=" + entry.ticket + "&roomChild=" + encodeURIComponent(entry.childId) + (entry.rewardPending ? "&roomPending=1" : "");
  // Reward references contain child and session identifiers. They must not
  // travel in the HTTP request to load a WebView or in its Referer header.
  const privateUrl = handoff.pendingPayload ? url + '&pending=' + encodeURIComponent(handoff.pendingPayload) : url;
  return { url: privateUrl, childId: entry.childId, profile, hostId, pendingIds: handoff.pendingIds };
}

/** Only the room page owns this lock; unlock restores the app's packaged default. */
export function createNativeRoomOrientation(getScreen = () => (globalThis as unknown as {
  plus?: { screen?: { lockOrientation(value: string): void; unlockOrientation(): void } };
}).plus?.screen) {
  let locked = false;
  function set(orientation: "portrait" | "landscape") {
    const screen = getScreen();
    if (!screen) return false;
    try {
      screen.lockOrientation(orientation + "-primary");
      locked = true;
      return true;
    } catch { return false; }
  }
  return {
    set,
    enter() {
      const screen = getScreen();
      if (!screen) return;
      try { screen.unlockOrientation(); locked = true; } catch { /* Screen API unavailable. */ }
    },
    leave() {
      if (!locked) return;
      locked = false;
      try { getScreen()?.lockOrientation("portrait-primary"); } catch { /* The room can still close. */ }
    },
  };
}
