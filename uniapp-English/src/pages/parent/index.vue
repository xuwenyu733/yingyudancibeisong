<template>
  <view ref="familyRoot" class="page">

    <view class="hero-row">
      <view class="hero-copy">
        <view class="title-wrap">
          <text class="title" role="heading" aria-level="1">家长中心</text>
          <text class="spark a">✦</text>
          <text class="spark b">✧</text>
        </view>
        <text class="muted slogan">每一点进步，都值得被看见</text>
      </view>
      <button class="home-pill" @click="goHome">‹ 返回孩子的学习页</button>
    </view>

    <view v-if="askingLeave && !guardianOpen" class="goal-shade">
      <view class="goal-confirm" role="dialog" aria-modal="true" aria-label="目标尚未保存">
        <text v-if="goalMessage" role="status">{{goalMessage}}</text>
        <text class="section-title" role="heading" aria-level="2">目标尚未保存</text>
        <text>当前选择每天 {{goal}} 个新词，{{ pacing ? '已开启' : '已关闭' }}复习预留。</text>
        <text v-if="current?.reviewLimitPerDay != null && current?.paceWithReviews != null">{{reviewLimit ? '每天最多计入 '+reviewLimit+' 道复习题。' : '复习只做自由巩固，不再计分。'}}</text>
        <text v-if="goalConflict">目标已在别处更新，请继续编辑并核对。</text>
        <button class="btn" :disabled="goalSaving || goalConflict" @click="decideLeave('save')">保存后离开</button>
        <button class="btn btn-line" :disabled="goalSaving" @click="decideLeave('discard')">放弃修改</button>
        <button class="btn btn-line" :disabled="goalSaving" @click="decideLeave('stay')">继续编辑</button>
      </view>
    </view>
    <view v-if="notice" class="card" role="status">{{ notice }}</view>
    <view v-if="loading" class="card" role="status">正在读取孩子的档案…</view>
    <view v-else-if="loadError" class="card" role="alert">
      <view v-if="current" class="profile-name">{{ current.nickname }}</view>
      {{ loadError }}
      <button class="btn btn-line" @click="load">重新加载</button>
      <button class="btn btn-line" @click="logout">退出登录</button>
    </view>
    <template v-else>
    <view class="card child-card">
      <view class="profile-name">{{ current ? current.nickname : "孩子档案" }}</view>
      <text v-if="current && hasDuplicate(current)" class="muted">{{subtitle(current)}}</text>
      <text class="muted">{{ current ? gradeLabel(current.grade) + " · 当前学习档案" : "添加孩子后就能查看学习记录" }}</text>
      <view class="child-grid">
        <view class="book-picker">
          <OptionPicker
            v-if="volumeLabels.length"
            label="学习教材"
            :range="volumeLabels" :disabled="updating || promoting"
            :value="volumeIndex"
            @change="onTextbook"
          >
            <view class="select-field">
              <text class="select-text">{{ volumeLabels[volumeIndex] || "未选择教材" }}</text>
              <text class="chevron">▾</text>
            </view>
          </OptionPicker>
          <view v-else class="select-field muted-field">{{bookError ? '教材暂不可用' : '暂无可用教材'}}</view>
        </view>

        <view class="switch-picker">
          <button id="switch-child-trigger" class="action-chip" :disabled="switching || promoting" aria-haspopup="dialog"
            :aria-expanded="childSheetOpen" @click="openChildSheet">切换孩子</button>
        </view>

        <text class="muted hint">{{ gradeBooks.length ? "切换词书后，已学记录会保留" : "当前年级暂无可用词书，点刷新档案重试。" }}</text>
        <button class="action-chip add-chip" @click="goCreate">添加孩子</button>
      </view>
    </view>


    <view v-if="current" class="card promotion">
      <view v-if="bookError" role="alert">教材暂不可用。{{bookError}}<button class="btn btn-line" @click="panels.reloadBooks()">重试教材</button></view>
      <button class="btn btn-line" :disabled="updating || promoting" @click="panels.revisit()">刷新档案</button>
      <button class="btn btn-line" v-if="nextBooks.length" :disabled="updating || promoting" :aria-expanded="!!promotion" @click="panels.togglePromotion()">
        {{promotion ? '取消升年级' : '升至' + gradeLabel(current.grade + 1)}}
      </button>
      <button v-if="current.previousGrade && current.previousBook && !promotion" class="btn btn-line" :disabled="promoting || goalSaving" @click="askUndo">恢复上次年级</button>
      <template v-if="promotion">
        <text>{{ subtitle(current) }} 将升至{{ gradeLabel(current.grade + 1) }}。原来的成绩、待复习词和积分都会保留。误操作可申请恢复上一次年级。</text>
        <OptionPicker label="下一年级教材" :range="promotionLabels" :value="promotionIndex" :disabled="promoting" @change="pickPromotion">
          <view class="select-field"><text class="select-text">{{promotionLabels[promotionIndex]}}</text><text class="chevron">▾</text></view>
        </OptionPicker>
        <button class="btn" :disabled="updating || goalSaving || promoting || promotion==='select:'" @click="panels.promote()">确认升年级</button>
      </template>
      <text role="status" v-if="promotionNotice || planError">{{planError || promotionNotice}}</text>
    </view>
    <view v-if="current" class="card daily-target" aria-label="每日新词目标">
      <view class="goal-copy">
        <text>每日新词目标</text>
        <text>{{ current.nickname }} · 每天{{ current.paceWithReviews ? "最多" : "" }} {{ current.newWordsPerDay ?? 10 }} 个新词</text>
      </view>
      <view class="goal-actions">
        <view class="goal-count">
          <button :disabled="goalSaving || goal <= 1" aria-label="减少一个新词" @click="pickGoal(goal - 1)">−</button>
          <OptionPicker label="每日新词数量" :disabled="goalSaving" :range="goalLabels" :value="goal - 1" @change="pickGoal(Number($event.detail.value) + 1)">
            <view class="goal-select">{{ goal }} 个 ▾</view>
          </OptionPicker>
          <button :disabled="goalSaving || goal >= 30" aria-label="增加一个新词" @click="pickGoal(goal + 1)">＋</button>
        </view>
      </view>
      <view v-if="current.reviewLimitPerDay != null && current.paceWithReviews != null" class="review-goal">
        <view class="review-description">
          <text class="pace-name">每日复习上限</text>
          <text class="pace-summary">已保存 {{ current.reviewLimitPerDay }} 题 · 超出后可自由巩固</text>
        </view>
        <view class="review-count">
          <button aria-label="少计入一道复习题" :disabled="goalSaving || reviewLimit<=0" @click="pickReviewLimit(reviewLimit-1)">−</button>
          <OptionPicker label="每日计入的复习题数" :disabled="goalSaving" :range="reviewLabels" :value="reviewLimit" @change="pickReviewLimit(Number($event.detail.value))">
            <view class="goal-select">{{ reviewLimit }} 题 ▾</view>
          </OptionPicker>
          <button aria-label="多计入一道复习题" :disabled="goalSaving || reviewLimit>=40" @click="pickReviewLimit(reviewLimit+1)">＋</button>
        </view>
        <text class="review-explain" aria-live="polite">{{ reviewLimit===0 ? '选 0 题后，只做自由巩固。复习不再计入任务、周报或积分。' : '可选 0–40 题。调低上限不会扣回今天的成绩和积分。' }}</text>
      </view>
      <view v-if="current.paceWithReviews != null" class="pace-setting">
        <view class="pace-copy">
          <text class="pace-name">给复习留时间</text>
          <text v-if="reviewSummary" class="pace-summary">{{ reviewSummary }}</text>
        </view>
        <button class="pace-switch" :class="{ 'pace-on': pacing }" :disabled="goalSaving"
          aria-label="给复习留时间" :aria-pressed="pacing" @click="togglePacing">
          <text class="pace-track" aria-hidden="true"></text>{{ pacing ? '已开' : '已关' }}
        </button>
        <view class="pace-info" aria-live="polite">
          <text v-if="pacing && goalPreview" class="pace-preview">{{ goalPreview }}</text>
          <text v-if="reviewLimit===0">{{ pacing ? "" : "开启后，" }}只巩固期间，首页先建议 1 个新词。仍可按单元学到原目标。</text>
          <text v-else>{{ pacing ? "" : "开启后，" }}首页会按复习量调整新词建议。复习较多时可先只复习，自选单元仍可学到原目标。</text>
        </view>
      </view>
      <view class="plan-actions">
        <text class="plan-summary">{{ goalChanged ? '待保存' : '当前计划' }} · 新词 {{ goal }} 个{{ current.reviewLimitPerDay==null ? '' : ' · 复习最多 '+reviewLimit+' 题' }}</text>
        <button class="btn goal-save" :disabled="goalSaving || goalConflict || !goalChanged" @click="saveGoal">{{ goalSaving ? '保存中…' : '保存目标' }}</button>
      </view>
      <view v-if="goalConflict" class="goal-result goal-conflict" role="status">
        <text>目标已在别处更新。{{changedElsewhere}}重新读取后，再调整这里的设置。</text>
        <button class="goal-reload" @click="panels.revisit(undefined,true)">重新读取目标</button>
        <text v-if="goalMessage">{{ goalMessage }}</text>
      </view>
      <view v-else class="goal-result" role="status" aria-live="polite">{{ goalMessage || '每日新词可选 1–30 个。保存后影响当前孩子，已完成的练习保留。' }}</view>
    </view>

    <view v-if="childSheetOpen" class="sheet-mask" @click="closeChildSheet">
      <view id="switch-child-sheet" class="child-sheet" role="dialog" aria-modal="true" aria-label="选择孩子"
        @click.stop>
        <view class="sheet-head">
          <text class="sheet-title">选择孩子</text>
          <button class="sheet-close" tabindex="0" @click="closeChildSheet">关闭</button>
        </view>
        <view v-if="selectionError" role="alert" class="sheet-empty">{{ selectionError }}</view>
        <button
          :disabled="switching"
          v-for="child in children"
          :key="child.id"
          class="child-option" :aria-label="subtitle(child) + (child.id === currentId ? '，当前' : '，选择')"
          @click="pickChild(child.id)"
        >
          <view class="child-option-main">
            <text class="child-option-name">{{ child.nickname }}</text>
            <text class="muted">{{ hasDuplicate(child) ? subtitle(child) : gradeLabel(child.grade) }}</text>
          </view>
          <text v-if="child.id === currentId" class="child-current">当前</text>
          <text v-else class="child-pick">选择</text>
        </button>
        <view v-if="!children.length" class="sheet-empty muted">还没有孩子档案</view>
        <button class="btn btn-line" @click="goCreate">添加孩子</button>
      </view>
    </view>

    <view v-if="weeklyError" class="card" role="alert">周报暂不可用。{{weeklyError}} <button class="btn btn-line" @click="panels.reloadWeekly()">重新加载</button></view>
    <view v-else-if="!report" class="card" role="status">正在读取周报…</view>
    <template v-if="report">
    <view class="section-head">
      <text class="section-title" role="heading" aria-level="2">近 7 天 · {{ report?.period?.start }} 至 {{ report?.period?.end }}</text>
    </view>

    <view class="card overview">
      <view class="stat">
        <view class="icon-slot">📖</view>
        <text class="stat-label">学习词次</text>
        <view class="num-row">
          <text class="num green">{{ report?.studiedCount || 0 }}</text>
        </view>
      </view>
      <view class="divider" />
      <view class="stat">
        <view class="icon-slot">✅</view>
        <text class="stat-label">答题正确率</text>
        <view class="num-row">
          <text class="num green">{{ weeklyAccuracy(report) }}</text>
        </view>
      </view>
      <view class="divider" />
      <view class="stat">
        <view class="icon-slot">📅</view>
        <text class="stat-label">打卡天数</text>
        <view class="num-row">
          <text class="num orange">{{ report?.activeDays || 0 }}</text>
          <text class="num-unit orange">天</text>
        </view>
      </view>
    </view>

    <view class="card trail">
      <view class="row-between">
        <text class="section-title" role="heading" aria-level="2">这一周的学习足迹</text>
        <button class="link" @click="goReport">查看完整周报 ›</button>
      </view>
      <text v-if="report && !report.studiedCount" class="empty-week">近 7 天还没有普通练习词次。记忆小测和小屋任务单独统计。</text>
      <view v-else class="trail-body">
        <view class="chart">
          <view v-for="item in dailyRows" :key="item.date" class="chart-col">
            <text class="bar-num">{{ item.count }}</text>
            <view class="chart-bar" :style="{ height: barHeight(item.count) }" />
            <text class="day">{{ item.date.startsWith("empty-") ? "—" : item.date.slice(5) }}</text>
          </view>
        </view>
        <view class="total-box">
          <text class="total-label">合计词次</text>
          <text class="total-num">{{ report?.studiedCount || 0 }}</text>
        </view>
      </view>
    </view>

    <LearningEvidence class="week-evidence" :report="report" />
    </template>
    <view class="card remind">
      <text class="section-title" role="heading" aria-level="2">学习提醒</text>
      <view v-if="reminderError" role="alert">提醒暂不可用。{{ reminderError }}<button class="btn btn-line" @click="panels.reloadReminder()">重试提醒</button></view>
      <view v-else-if="!reminder" role="status">正在读取提醒…</view>
      <template v-else>
      <view class="switch-row">
        <text class="switch-label">每日提醒</text>
        <switch :key="reminderReset" color="#2eb086" :checked="reminder?.enabled" :disabled="promoting || updating || !reminder" @change="onToggle" />
      </view>
      <view class="time-row">
        <text class="switch-label">提醒时间（北京时间）</text>
        <OptionPicker :key="'time-'+reminderReset" label="提醒时间" :disabled="promoting || updating || !reminder" :range="timeOptions" :value="timeIndex" @change="onTime">
          <view class="select-field time-select">
            <text class="select-text">{{ timeOptions[timeIndex] }}</text>
            <text class="chevron">▾</text>
          </view>
        </OptionPicker>
      </view>
      <text v-if="legacyTime && !reminder?.reminderTime" class="muted tip-line">旧版曾在本机记录 {{ legacyTime }}，重新选择后保存到家庭。</text>
      <text class="muted tip-line">全家共用。北京时间 {{reminder.reminderTime || "20:00"}} 起检查，22:00 后不再发送。还有孩子未练习时，每天最多提醒一次。</text>
      <text class="muted" v-if="!reminder.enabled || reminder.latestState || reminder.nextGrantDay">{{reminder.enabled ? "" : "当前提醒关闭。"}}{{reminder.latestState || ""}}{{reminder.nextGrantDay ? " 下个可用日期 "+reminder.nextGrantDay : ""}}</text>
      <text v-if="reminderNotice" role="status" class="muted reminder-notice">{{ reminderNotice }}</text>
      <text v-if="reminder.refreshPending" role="status">设置已保存，提醒状态需要重新读取。</text>
      <button v-if="reminder.refreshPending" class="btn btn-line" :disabled="promoting || updating" @click="panels.reloadReminder()">更新提醒状态</button>
      <text class="muted tip-line">{{ reminder?.mode === 'mock' ? '当前仅支持预览，不会发送微信消息。' : '需在小程序授权并由服务端定时检查。' }}</text>
      <view class="auth-row">
          <!-- #ifndef MP-WEIXIN -->
          <text v-if="reminder?.mode==='wechat'" class="muted">微信通知{{reminder.accepted ? '已授权' : '待授权，去微信小程序的家长中心开启'}}</text>
          <!-- #endif -->
          <!-- #ifdef MP-WEIXIN -->
          <text v-if="reminder?.mode==='wechat' && subscriptionWarning" class="muted" role="status">{{ subscriptionWarning }}</text>
          <button v-if="reminder?.mode === 'wechat' && !subscriptionWarning" :disabled="subscribing || promoting || updating" class="auth-left" @click="subscribe">
          <text class="wx">💬</text>
          <text class="muted">微信通知{{ reminder?.accepted ? "已授权" : "待授权" }}</text>
          <text class="info">›</text>
        </button>
        <!-- #endif -->
        <button class="setup-chip" :disabled="testing || updating || promoting" @click="testSend">
          {{ testing ? "正在预览…" : "测试提醒" }}
        </button>
      </view>
      </template>
    </view>

    <view v-if="report?.studiedCount" class="tip">
      <image
        class="tip-art" aria-hidden="true"
        src="/static/illustrations/parent-tip.png?v=20261110w2"
        mode="aspectFill"
      />
      <view class="tip-copy">
        <text class="tip-title">陪伴小建议</text>
        <text class="muted">{{report?.wrongTop?.length ? '先肯定坚持，再一起复习还没记牢的单词。' : '今天找个刚学过的词，请孩子换一个场景说句话。'}}</text>
      </view>
    </view>

    <view v-if="connected" class="card family-practice device-panel">
      <text class="device-heading">家庭账号 · 登录设备</text>
      <text class="muted">用相同家庭账号登录，选择同一个孩子，就能接着学习。离线答案请在原设备联网后再同步。</text>
      <button class="btn btn-line" :disabled="loadingDevices" @click="listDevices">{{ loadingDevices ? '请稍候…' : opened ? '刷新登录设备' : '查看登录设备' }}</button>
      <text class="muted" v-if="opened">退出登录不会远程删除已下载的内容。设备丢失时，请同时在家庭电脑解除配对。</text>
      <text v-if="opened && devices.length" class="muted device-list-summary" role="status">
        {{deviceCount===1 ? '目前只有这次登录。' : '已显示 '+devices.length+' / '+deviceCount+' 次登录。'}}同一台设备可以有多次登录，最近使用时间包含同步活动。
      </text>
      <button class="btn btn-line" v-if="opened" :disabled="loadingDevices" @click="collapseDevices">收起登录设备</button>
      <button v-if="deviceSelection && deviceCount > 1 && selectedDevice !== 'others'" class="btn btn-line" :disabled="loadingDevices" @click="selectDevice('others')">退出其他所有登录（{{ deviceCount - 1 }}）</button>
      <view v-if="selectedDevice === 'others'" class="device-fields">
        <text>保留当前登录，退出本家庭其他 {{ deviceCount - 1 }} 次登录（包括未展开的记录）。这些设备重新连接时需要登录，未同步练习仍留在原设备。</text>
        <input id="device-account" v-model.trim="deviceAccount" class="field" aria-label="确认家庭账号" placeholder="家庭账号" maxlength="32" />
        <input :key="devicePasswordVersion" id="device-password" v-model="devicePassword" class="field" :password="true" aria-label="验证家庭密码" placeholder="输入密码确认" maxlength="128" />
        <button class="btn" :disabled="loadingDevices || !deviceAccount || devicePassword.length < 10" @click="revokeDevice">确认只保留当前登录</button>
        <button class="btn btn-line" :disabled="loadingDevices" @click="cancelRevoke">取消</button>
      </view>
      <view v-for="device in devices" :key="device.id" class="device-row">
        <text class="device-name">{{ device.alias || device.name }}{{ device.current ? ' · 当前登录' : '' }}</text>
        <text v-if="device.alias && device.alias!==device.name" class="muted">设备类型 {{ device.name }}</text>
        <text class="muted">登录于 {{ deviceTime(device.createdAt) }} · 最近使用 {{ deviceTime(device.lastSeenAt) }}</text>
        <button v-if="renaming!==device.id" class="btn btn-line" :disabled="loadingDevices" @click="editAlias(device)">设置设备别称</button>
        <template v-if="renaming===device.id">
          <input v-model.trim="aliasText" class="field" aria-label="家庭内设备别称" placeholder="例如学习平板，勿填真实姓名" maxlength="16" />
          <button class="btn btn-line" :disabled="loadingDevices" @click="saveAlias">保存别称</button>
          <button class="btn btn-line" :disabled="loadingDevices" @click="cancelRevoke">取消命名</button>
        </template>
        <button v-if="!device.current && selectedDevice !== device.id" class="btn btn-line" :disabled="loadingDevices" @click="selectDevice(device.id)">让这次登录退出</button>
        <view v-if="selectedDevice === device.id" class="device-fields">
          <text>仅退出「{{device.alias || device.name}}」的这次登录。原设备上还没同步的内容不会传过来。</text>
          <input id="device-account" v-model.trim="deviceAccount" class="field" aria-label="确认家庭账号" placeholder="家庭账号" maxlength="32" />
          <input :key="devicePasswordVersion" id="device-password" v-model="devicePassword" class="field" :password="true" aria-label="验证家庭密码" placeholder="输入密码确认" maxlength="128" />
          <button class="btn" :disabled="loadingDevices || !deviceAccount || devicePassword.length < 10" @click="revokeDevice">确认退出这次登录</button>
          <button class="btn btn-line" :disabled="loadingDevices" @click="cancelRevoke">取消</button>
        </view>
      </view>
      <button class="btn btn-line" v-if="deviceCursor" :disabled="loadingDevices" @click="listDevices(true)">更多登录记录（共 {{deviceCount}} 项）</button>
      <text v-if="deviceNotice" role="status">{{ deviceNotice }}</text>
    </view>
    <!-- #ifdef H5 -->
    <view v-if="connected" class="card family-practice device-panel">
      <text class="device-heading">把旧离线版的学习记录带过来</text>
      <text class="muted">在旧离线版的家长中心导出学习文件，选择后先核对。会另建档案，保留旧档和当前账号的记录。</text>
      <button class="btn btn-line" :disabled="importing" @click="chooseArchive">选择离线学习文件</button>
      <view v-if="lockedFile" class="device-fields">
        <input id="transfer-code" :key="'archive-key-'+credentialRevision" :disabled="importing" v-model="filePassword" class="field" password aria-label="迁移口令" placeholder="请输入迁移口令" maxlength="128" />
        <button class="btn" :disabled="importing || filePassword.length < 10" @click="unlockArchive">在本机解锁</button>
        <button class="btn btn-line" @click="clearTransfer">取消</button>
      </view>
      <view v-if="transfer" class="device-fields">
        <text>{{ transfer.nickname }} · {{ transfer.grade }} 年级 · 已学 {{ transfer.count }} 词</text>
        <text class="muted">{{transfer.summary}}</text>
        <text class="muted">迁入教材、目标、复习进度和错词。未完成的练习、成绩、积分和小屋相册仍留在旧版。请家长核对接收档案的家庭账号。</text>
        <input id="transfer-account" v-model.trim="importAccount" class="field" aria-label="接收档案的家庭账号" placeholder="家庭账号" maxlength="32" />
        <input id="transfer-password" :key="'archive-confirm-'+credentialRevision" :disabled="importing" v-model="importPassword" class="field" :password="true" aria-label="迁移确认密码" placeholder="输入家庭密码确认" maxlength="128" />
        <button class="btn" :disabled="importing || !importAccount || importPassword.length < 10" @click="restoreArchive">{{ importing ? '正在核对记录…' : transfer.count ? '确认迁入新档案' : '只迁入档案设置' }}</button>
        <button class="btn btn-line" :disabled="importing" @click="clearTransfer">取消</button>
      </view>
      <text v-if="transferMessage" role="status">{{ transferMessage }}</text>
    </view>
    <!-- #endif -->
    <view class="card family-practice">
      <button class="btn btn-line" :aria-expanded="showBind" @click="toggleBind">{{ connected ? '家庭账号恢复与小屋权限' : '换设备时如何找回档案' }}</button>
      <view v-if="showBind" class="family-practice">
        <text v-if="connected" class="muted">换设备时用同一个家庭账号登录，选择同一个孩子。需要更新恢复码或调整权限时，请在下方验证身份。</text>
        <text v-else class="muted">给当前家庭绑定账号，之后可以在电脑和手机继续学习。</text>
        <input id="permission-account" :disabled="binding" v-model.trim="loginName" class="field" maxlength="32" aria-label="家庭账号" :placeholder="connected ? '家庭账号' : '设置家庭账号'" />
        <input id="permission-password" :key="privateEpoch" :disabled="binding" v-model="loginPassword" class="field" :password="true" maxlength="128" aria-label="密码" :placeholder="connected ? '家庭密码' : '设置至少 10 个字符的密码'" />
        <PrivacyNotice v-if="!connected" v-model="bindingConsent" />
        <button v-if="!connected" class="btn" :disabled="binding || !loginName || loginPassword.length < 10" @click="connectFamily">绑定当前家庭</button>
        <text class="muted">生成新恢复码会使旧码失效。获取后请先私下保存，收起面板或离开页面会清除显示。</text>
        <button class="btn btn-line" :disabled="binding || !loginName || loginPassword.length < 10" @click="getRecoveryCode">用已有密码生成恢复码</button>
        <view v-if="connected && currentId" class="family-practice">
          <text class="muted">家长验证后可修改小屋权限。好友分享最多 7 天，关闭即撤下。私聊最多 30 天，关闭后无法读写，清空记录请单独操作。</text>
          <button class="btn btn-line" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat()">查看好友权限</button>
          <button class="btn btn-line" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(true)">开启私聊</button>
          <button class="btn btn-line" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(false)">关闭私聊</button>
          <button class="btn btn-line" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(undefined, true)">允许朋友参观</button>
          <button class="btn btn-line" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(undefined, false)">暂停朋友参观</button>
          <button class="btn btn-line" :disabled="binding || !loginName || loginPassword.length < 10" @click="setRoomChat(undefined, undefined, true)">开启好友分享</button>
          <button class="btn btn-line" :disabled="binding || !loginName || loginPassword.length < 10" @click="confirmRoomPrivacy(false)">关闭并撤下分享</button>
          <button class="btn btn-line" :disabled="binding || !loginName || loginPassword.length < 10" @click="confirmRoomPrivacy(true)">清空孩子全部私聊</button>
        </view>
        <text v-if="bindingMessage" role="status" selectable>{{ bindingMessage }}</text>
        <button class="btn" v-if="sensitiveResult" @click="clearCredentials">已保存，隐藏恢复码</button>
      </view>
    </view>
    <button class="btn btn-line logout" @click="logout">退出登录</button>
    <BrandBar :child-text="childText" />
    </template>
    <PrivacyCenter ref="privacyPanel" :connected="connected" :child-id="currentId" :nickname="current?.nickname" :ids="privacyIds" @end="finishLogout" />
  </view>
</template>

<script setup lang="ts">
import { guardianOpen } from '../../utils/guardian-access';
import PrivacyCenter from '../../components/PrivacyCenter.vue'
import PrivacyNotice from '../../components/PrivacyNotice.vue'
const privacyPanel = ref<InstanceType<typeof PrivacyCenter> | null>(null)
const bindingConsent=ref(false)
function confirmRoomPrivacy(chat:boolean) {
  const warning='当前孩子为“'+(current.value?.nickname || '当前档案')+'”。'+(chat?'永久清空该孩子与所有朋友的双方对话？清空后不会自动关闭私聊。':'关闭分享并撤下已分享的装修码和展厅作品？私人相册会保留。')
  uni.showModal({title:'请家长确认',content:warning,success:r=>{ if(r.confirm)void setRoomChat(undefined,undefined,chat?undefined:false,chat||undefined) }})
}

import OptionPicker from "../../components/OptionPicker.vue";
// #ifdef MP-WEIXIN
import { acceptReminder } from '../../api';
import { subscriptionIssue, wechatSubscription, confirmedSubscription } from '../../utils/wechat-entry';
// #endif
import { bookLabel, isStudyBook } from "../../utils/learning-copy";
import { weeklyAccuracy } from '../../utils/weekly-poster';
import LearningEvidence from '../../components/LearningEvidence.vue';
import { changeRoomChat } from '../../utils/room-bridge';
import { computed, nextTick, ref, watch, onMounted, onUnmounted } from "vue";
// #ifdef H5
import { useH5InputLabels } from '../../utils/h5-input-labels';
const familyRoot = ref<unknown>();
useH5InputLabels(familyRoot,['permission-account','permission-password','device-account','device-password','transfer-account','transfer-password','transfer-code','data-owner','data-password','confirm-deletion']);
// #endif
import { useFamilyPanels } from '../../utils/family-panels';
import { onShow, onHide, onUnload, onBackPress } from "@dcloudio/uni-app";
import {
  bindFamily,
  issueFamilyRecoveryCode,
  previewReminder,
  selectChild,
  updateChildTextbook,
} from "../../api";
import { useSessionStore } from "../../stores/session";
import type {
  Child,
  ReminderStatus,
  Textbook,
  WeeklyReport,
} from "../../types/api";
import BrandBar from "../../components/BrandBar.vue";
import { ensureLogin } from "../../utils/auth";
import { errorMessage, gradeLabel } from "../../utils/format";
import { learningSessionIsCurrent } from "../../utils/learning-session";
import { useDailyGoal, notifyPlanChange } from '../../utils/daily-goal';
import { useFamilyDevices } from '../../utils/family-devices';
import { useGuardianPage } from "../../utils/use-guardian-page";

const children = ref<Child[]>([]);
const privacyIds = computed(()=>children.value.map(c=>c.id));
const switching = ref(false);
const selectionError = ref('');
const notice = ref("");
const updating = ref(false);
const currentId = ref<string | null>(null);
const report = ref<WeeklyReport | null>(null);
const reminder = ref<ReminderStatus | null>(null);
const books = ref<Textbook[]>([]);
const testing = ref(false);
const childSheetOpen = ref(false);
const session = useSessionStore();
const showBind = ref(false);
function toggleBind() {
  if (showBind.value) clearCredentials()
  showBind.value = !showBind.value
}
const loginName = ref("");
const loginPassword = ref("");
const binding = ref(false);
const bindingMessage = ref("");

const privateEpoch = ref(0)
const sensitiveResult = ref(false)
function clearCredentials() {
  loginPassword.value = bindingMessage.value = ''
  sensitiveResult.value = false
  privateEpoch.value++
}
// #ifdef H5
let privacyDelay: ReturnType<typeof setTimeout> | undefined
function restoreFocus() { clearTimeout(privacyDelay) }
function loseFocus() { restoreFocus(); privacyDelay = setTimeout(clearCredentials, 30000) }
function hiddenCredentials() { if (document.hidden) clearCredentials() }
onMounted(() => {
  window.addEventListener('blur', loseFocus)
  window.addEventListener('focus', restoreFocus)
  document.addEventListener('visibilitychange', hiddenCredentials)
})
onUnmounted(() => {
  restoreFocus()
  window.removeEventListener('blur', loseFocus)
  window.removeEventListener('focus', restoreFocus)
  document.removeEventListener('visibilitychange', hiddenCredentials)
})
// #endif
let previewTurn = 0
watch(() => reminder.value?.version, changedReminder)
function changedReminder() {
  previewTurn++

}
async function setRoomChat(enabled?: boolean, visitsEnabled?: boolean, sharingEnabled?: boolean, clearChat?: boolean) {
  const profile = scope.start();
  if (!profile || binding.value || !currentId.value || !loginName.value || loginPassword.value.length < 10) return;
  const childId = currentId.value;
  binding.value = true;
  bindingMessage.value = '';
  try {
    const result = await changeRoomChat({ username: loginName.value.trim(), password: loginPassword.value, childId, enabled, visitsEnabled, sharingEnabled, clearChat });
    if (scope.current(profile)) bindingMessage.value = (result.chatCleared?'已清空私聊。':'') + (typeof result.sharingEnabled === 'boolean' ? (result.sharingEnabled?'好友分享已允许。':'好友分享已关闭。'):'') + '私聊' + (result.enabled ? '已开启。' : '已关闭。') + (typeof result.visitsEnabled === 'boolean' ? (' 朋友参观' + (result.visitsEnabled ? '已允许。' : '已暂停。')) : '');
  } catch (error) {
    if (scope.current(profile)) bindingMessage.value = errorMessage(error);
  } finally {
    if (scope.current(profile)) { loginPassword.value = ''; binding.value = false; }
  }
}

async function getRecoveryCode() {
  const profile = scope.start();
  if (!profile || binding.value || !loginName.value || loginPassword.value.length < 10) return;
  binding.value = true;
  bindingMessage.value = '';
  try {
    const epoch=privateEpoch.value
    const result = await issueFamilyRecoveryCode(loginName.value.trim(), loginPassword.value);
    if (scope.current(profile) && epoch===privateEpoch.value) {
      sensitiveResult.value=true
      bindingMessage.value = '请私下保存此一次性恢复码。重新生成会使旧码失效。' + result.recoveryCode
    }
  } catch (error) {
    const status = (error as {status?:number}).status
    if (scope.current(profile)) bindingMessage.value = (!status || status === 408 || status >= 500)
      ? '没有收到更新结果。旧恢复码可能已失效，请先保持登录，联网后重新生成并保存新码。'
      : errorMessage(error)
  } finally {
    if (scope.current(profile)) { loginPassword.value = ''; binding.value = false; }
  }
}

async function connectFamily() {
  const profile = scope.start();
  if (!profile || connected.value || binding.value) return;
  if (!bindingConsent.value) { bindingMessage.value = '请监护人阅读并同意儿童个人信息保护规则。'; return; }
  binding.value = true;
  bindingMessage.value = '';
  try {
    const result = await bindFamily(loginName.value.trim(), loginPassword.value, bindingConsent.value);
    if (!learningSessionIsCurrent(profile.session)) return;
    if (!result.token || !profile.account || result.user?.id !== profile.account) throw new Error('无法确认家庭账号，请重新登录。');
    const wasShown = scope.current(profile);
    session.setToken(result.token);
    scope.refresh();
    if (wasShown) notice.value = '绑定成功。换设备时用这个家庭账号登录，即可打开当前档案。';
  } catch (error) {
    if (scope.current(profile)) bindingMessage.value = errorMessage(error);
  } finally {
    if (scope.current(profile)) { loginPassword.value = ''; binding.value = false; }
  }
}

const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
const timeOptions = ["系统默认 20:00", "19:00", "19:30", "20:00", "20:30", "21:00"];
const reminderReset = ref(0);
const legacyTime = ref("");
// Never silently turn an older local note into a family-wide notification.
function readTime(account: string) {
  try {
    const value = account && uni.getStorageSync("wq_reminder_time:" + account);
    return timeOptions.indexOf(value) > 0 ? value : "";
  } catch { return ""; }
}

const current = computed(() => children.value.find((item) => item.id === currentId.value));
const gradeBooks = computed(() =>
  current.value ? books.value.filter((item) => item.grade === current.value!.grade && isStudyBook(item, current.value!.textbookId)) : [],
);
const volumeLabels = computed(() =>
  gradeBooks.value.map((item) => bookLabel(item)),
);
const volumeIndex = computed(() => {
  if (!current.value?.textbookId) return 0;
  const index = gradeBooks.value.findIndex((item) => item.id === current.value!.textbookId);
  return index >= 0 ? index : 0;
});
const childText = computed(() =>
  current.value ? `${current.value.nickname} · ${gradeLabel(current.value.grade)}` : "还没有孩子档案",
);
const timeIndex = computed(() =>
  Math.max(0, timeOptions.findIndex((item) => item === reminder.value?.reminderTime)),
);
const dailyRows = computed(() => {
  if (report.value?.daily?.length) return report.value.daily;
  return weekdays.map((_, index) => ({ date: `empty-${index}`, count: 0 }));
});
const maxCount = computed(() =>
  Math.max(1, ...dailyRows.value.map((item) => item.count)),
);

function barHeight(count: number) {
  if (!count) return "0px";
  return `${Math.max(8, Math.round((count / maxCount.value) * 140))}rpx`;
}

const { choosingArchive, lockedFile, filePassword, credentialRevision, unlockArchive, chooseArchive, restoreArchive, clearTransfer, transfer, transferMessage, importing, importAccount, importPassword,
  connected, devices, selectedDevice, deviceAccount, devicePassword, deviceNotice, loadingDevices, opened, deviceSelection, devicePasswordVersion,
  closeDevices, collapseDevices, deviceCursor, deviceCount, renaming, aliasText, editAlias, saveAlias, deviceTime, listDevices, selectDevice, cancelRevoke, revokeDevice } = useFamilyDevices(() => scope);

const scope = useGuardianPage(() => {
  privacyPanel.value?.resetProfile()
  closeDevices();
  clearCredentials()
  changedReminder()
  panels.reset();
  resetGoal();
  hideChildSheet(false);
  switching.value = binding.value = testing.value = updating.value = false;
  showBind.value = false;
  loginName.value = loginPassword.value = bindingMessage.value = notice.value = '';
  children.value = [];
  currentId.value = null;
  books.value = [];
  legacyTime.value = "";
  report.value = reminder.value = null;
}, async (family, profile) => {
  children.value = family.items;
  currentId.value = family.currentChildId;
  resetGoal(current.value);
  legacyTime.value = readTime(profile.account);
  panels.start(profile);
}, profile => { void panels.revisit(profile); });
const { goal, goalLabels, reviewLimit, reviewLabels, pickReviewLimit, pacing, goalSaving, goalMessage, goalChanged, reviewSummary,
  goalPreview, resetGoal, pickGoal, togglePacing, saveGoal, goalConflict, changedElsewhere, applyRemoteGoal, confirmLeave, askingLeave, decideLeave,
  watchGoal, unwatchGoal } = useDailyGoal(scope, () => current.value, report);
const panels = useFamilyPanels(scope, children, () => current.value, books, reminder, report, applyRemoteGoal, () => updating.value || switching.value || goalSaving.value);
import { syncGoalDialog } from '../../utils/dialog-focus';
function askUndo() {
 const name=current.value?.nickname
 if(!name)return
 const selected=current.value?.id
 const message='恢复“'+name+'”上次升年级前的词书和年级？历史记录会保留。'
 uni.showModal({title:"撤销升年级",content:message,success:r=>{if(r.confirm&&current.value?.id===selected)void panels.undoPromotion()}})
}
// #ifdef H5
watch([askingLeave,guardianOpen],async ([open,verifying])=>{
  await nextTick()
  syncGoalDialog(open&&!verifying,()=>{void decideLeave('stay')})
})
onUnmounted(()=>syncGoalDialog(false,()=>{}))
// #endif
const { subtitle, hasDuplicate, bookError, reminderError, reminderNotice, weeklyError, planError, promotion, promoting, promotionNotice, nextBooks } = panels;
const promotionLabels = computed(() => ['请选择下一年级教材',...nextBooks.value.map(b=>bookLabel(b))]);
const promotionIndex = computed(() => Math.max(0,1+nextBooks.value.findIndex(b=>b.id===promotion.value)));
function pickPromotion(e:{detail:{value:number|string}}) {
  if(promoting.value)return;
  const index=Number(e.detail.value);
  if(index===0){promotion.value='select:';return;}
  const book=nextBooks.value[index-1];
  if(book)promotion.value=book.id;
}
const { loading, loadError, load } = scope;

async function openChildSheet() {
  if (!scope.start() || !await confirmLeave() || !scope.start()) return;
  selectionError.value = '';
  childSheetOpen.value = true;
  uni.hideTabBar({ animation:false });
  // #ifdef H5
  // Listen to the native DOM event. A uni-view may normalize currentTarget
  // and lose the browser's keyboard event before the modal can contain it.
  document.addEventListener('keydown', onChildSheetKey, true);
  void nextTick(() => document.querySelector<HTMLElement>("#switch-child-sheet .sheet-close")?.focus());
  // #endif
}
function hideChildSheet(restoreFocus: boolean) {
  if (!childSheetOpen.value) return;
  childSheetOpen.value = false;
  uni.showTabBar({ animation:false });
  // #ifdef H5
  document.removeEventListener('keydown', onChildSheetKey, true);
  if (restoreFocus) void nextTick(() => document.getElementById("switch-child-trigger")?.focus());
  // #endif
}
function closeChildSheet() { hideChildSheet(true); }


function onChildSheetKey(event: KeyboardEvent) {
  if (guardianOpen.value) return;
  // #ifdef H5
  const sheet = document.getElementById('switch-child-sheet');
  if (!sheet || !childSheetOpen.value || event.isComposing || event.defaultPrevented) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeChildSheet();
  } else if (event.key === 'Tab') {
    const controls = sheet.querySelectorAll<HTMLElement>('[tabindex="0"]:not([disabled])');
    const first = controls[0];
    const last = controls[controls.length - 1];
    const boundary = event.shiftKey ? first : last;
    if (boundary && (document.activeElement === boundary || !sheet.contains(document.activeElement))) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  }
  // #endif
}

async function pickChild(id: string) {
  const profile = scope.start();
  if (!profile || switching.value) return;
  if (id === currentId.value) { closeChildSheet(); return; }
  selectionError.value = '';
  switching.value = true;
  try {
    const result = await selectChild(id);
    currentId.value = result.currentChildId;
    report.value = null;
    try {
      uni.setStorageSync("wq_avatar_id",uni.getStorageSync("wq_avatar_"+id) || "mint");
      uni.setStorageSync("wq_stage",result.child.grade >= 7 ? "junior":"primary");
    } catch { /* Display preferences are not the selected identity. */ }
    closeChildSheet();
    await load();
    if (scope.start()?.childId === id) uni.showToast({ title: "已切换孩子", icon: "none" });
  } catch (error) {
    if (scope.current(profile)) {
      if (childSheetOpen.value) selectionError.value = errorMessage(error);
      else notice.value = errorMessage(error);
    }
  } finally { if (scope.current(profile)) switching.value = false; }
}

async function onTextbook(event: { detail: { value: string | number } }) {
  const profile = scope.start();
  const child = current.value;
  const book = gradeBooks.value[Number(event.detail.value)];
  if (!profile || !child || !book || updating.value) return;
  if (promoting.value) return;
  panels.invalidate();
  updating.value = true;
  try {
    const saved = await updateChildTextbook(child.id, book.id,{fromTextbookId:child.textbookId||''});
    if (!scope.current(profile)) return;
    if (saved.id !== child.id || saved.textbookId !== book.id) throw new Error("未确认教材，请重新选择。");
    child.textbookId = saved.textbookId;
    notifyPlanChange();
    uni.showToast({ title: "教材已更新", icon: "success" });
  } catch (error) {
    if (scope.current(profile)) uni.showToast({ title: errorMessage(error), icon: "none" });
  } finally { if (scope.current(profile)) updating.value = false; }
}

async function onToggle(event: Event | {detail:{value:boolean}}) {
  const detail = (event as {detail?:{value?:boolean}}).detail;
  const profile = scope.start();
  if (!profile || updating.value || promoting.value || !reminder.value || typeof detail?.value !== 'boolean') return;
  updating.value = true;
  changedReminder();
  try {
    const confirmed=await panels.saveReminder(detail.value);
    if (!confirmed && scope.current(profile)) reminderReset.value++;
  } finally { if (scope.current(profile)) updating.value = false; }
}

async function onTime(event: { detail: { value: string | number } }) {
  const profile = scope.start();
  const index = Number(event.detail.value);
  if (!profile || updating.value || promoting.value || !reminder.value || !timeOptions[index]) return;
  const time = index ? timeOptions[index] : '';
  updating.value = true;
  changedReminder();
  try {
    const confirmed=await panels.saveReminder(time);
    if (!scope.current(profile)) return;
    if (!confirmed) { reminderReset.value++;return; }
    legacyTime.value = '';
    try { uni.removeStorageSync('wq_reminder_time:' + profile.account); } catch { /* Optional old preference. */ }
  } finally { if (scope.current(profile)) updating.value = false; }
}

// #ifdef MP-WEIXIN
const subscribing = ref(false)
const templateId = String(import.meta.env.VITE_WECHAT_SUBSCRIBE_TEMPLATE_ID || '').trim();
const subscriptionWarning = computed(()=>subscriptionIssue(templateId,reminder.value));
async function subscribe() {
  if (subscribing.value || promoting.value || updating.value || subscriptionWarning.value) return;
  const startedFor=scope.start();
  const expectedVersion=reminder.value?.version;
  if (!startedFor || expectedVersion===undefined) return;
  let allowed=false;
  try {
    subscribing.value=true;
    await wechatSubscription(templateId);
    if(!scope.current(startedFor))return;
    allowed=true;
    if(reminder.value?.version!==expectedVersion || subscriptionWarning.value)
      throw Error('提醒设置已变化，请重新核对。');
    changedReminder();
    panels.invalidate(true);
    const updated=await acceptReminder(expectedVersion,templateId);
    if(!scope.current(startedFor))return;
    if(!confirmedSubscription(updated,templateId,expectedVersion))
      throw Error('提醒设置未确认，请核对最新状态。');
    reminder.value=updated;
    uni.showToast({title:'授权成功',icon:'success'});
  } catch(error) {
    if(!scope.current(startedFor))return;
    // If the write reached the service but its response was lost, only
    // re-read. Never ask for a second authorization automatically.
    if(allowed)await panels.reloadReminder();
    if(scope.current(startedFor))uni.showModal({
      title:allowed?'请核对微信提醒':'未新增微信授权',
      content:allowed?'请核对最新提醒状态。若显示已授权，不用重复操作。':errorMessage(error),
      showCancel:false,
    });
  } finally {subscribing.value=false}
}
// #endif

async function testSend() {
  if (promoting.value) return
  if (testing.value || updating.value) return;
  const startedFor = scope.start();
  if (!startedFor) return;
  testing.value = true;
  const turn = ++previewTurn
  try {
    const result = await previewReminder()
    if (turn !== previewTurn) return;
    if (!scope.current(startedFor)) return;
    uni.showModal({
      title: "提醒预览",
      content: result.reason,
      showCancel: false,
    });
  } catch (error) {
    if (scope.current(startedFor) && turn===previewTurn) uni.showToast({ title: errorMessage(error), icon: "none" });
  } finally {
    if (scope.current(startedFor)) testing.value = false;
  }
}

async function goCreate() {
  if (!await confirmLeave()) return;
  hideChildSheet(false);
  uni.navigateTo({ url: "/pages/child/create?from=parent" });
}
async function goReport() {
  if (await confirmLeave() && scope.start()) uni.navigateTo({ url: "/pages/report/index" });
}
async function goHome() {
  if (!await confirmLeave()) return;
  uni.switchTab({ url: "/pages/home/index" });
}
async function logout() { if (await confirmLeave()) privacyPanel.value?.logout() }
function handleParentBack() {
  if(privacyPanel.value?.handleBack())return true
  if(askingLeave.value){void decideLeave('stay');return true}
  if(childSheetOpen.value){hideChildSheet(true);return true}
  if(promotion.value){panels.togglePromotion();return true}
  if(showBind.value){toggleBind();return true}
  if(goalChanged.value){void goHome();return true}
  return false
}
// #ifdef H5
const onParentBack=()=>{if(!handleParentBack())void goHome();return true}
type BackWindow=Window & {wordQuestParentBack?:()=>boolean}
const registerBack=()=>{(window as BackWindow).wordQuestParentBack=onParentBack}
function detachBack(){
  const w=window as BackWindow
  if(w.wordQuestParentBack===onParentBack)delete w.wordQuestParentBack
}
// #endif
onBackPress(handleParentBack);
// #ifdef H5
function guardTab(event:MouseEvent) {
  const tab=(event.target as HTMLElement)?.closest<HTMLElement>('.uni-tabbar__item');
  if(!tab || !goalChanged.value || !scope.start() || tab.textContent?.includes('家长中心')) return;
  event.stopImmediatePropagation();
  event.preventDefault();
  void Promise.resolve(confirmLeave()).then(ok=>{ if(ok && tab.isConnected) tab.click(); });
}
function protectDraft(event:BeforeUnloadEvent) {
  if (goalChanged.value && scope.start()) { event.preventDefault(); event.returnValue=true; }
}
// #endif
function finishLogout() {
  session.endLocal();
}

let selectingFile = false;
onShow(() => {
  if (!ensureLogin()) return;
  // A native document picker temporarily backgrounds Android's WebView.
  // Do not tear down its input or lose the result on the way back.
  if (selectingFile) {
    selectingFile = false;
    if (scope.start()) return;
  }
  // #ifdef H5
  registerBack();
  document.addEventListener('click',guardTab,true);
  window.addEventListener('beforeunload',protectDraft);
  // #endif
  scope.show();
  watchGoal();
});
function leaveParent() {
  clearCredentials()
  // #ifdef H5
  detachBack();
  document.removeEventListener('click',guardTab,true);
  window.removeEventListener('beforeunload',protectDraft);
  // #endif
  privacyPanel.value?.leave(); bindingConsent.value=false;
  selectingFile = false;
  unwatchGoal();
  hideChildSheet(false);
  scope.hide();
}
onHide(() => {
  // #ifdef H5
  if (choosingArchive() && document.hidden && /^#\/pages\/parent\/index(?:\?|$)/.test(location.hash)) {
    selectingFile = true;
    loginPassword.value = devicePassword.value = importPassword.value = "";
    return;
  }
  // #endif
  leaveParent();
});
onUnload(leaveParent);
</script>

<style scoped src="../../../../packages/design-system/parent-goal.css"></style>
<style scoped>
.device-panel, .device-row, .device-fields { display:flex; flex-direction:column; gap:10px; align-items:stretch; }
.device-panel .device-heading { font-weight:800; font-size:18px; }
.device-name { font-weight:700; }
.device-row { padding:12px 0; border-top:1px solid rgba(24,108,91,.15); }
.device-panel .field { box-sizing:border-box; width:100%; min-width:0; }
.device-panel .btn { align-self:flex-start; margin:0; }


.profile-name {font-size:22px; font-weight:750; margin-bottom:2px; overflow-wrap:anywhere;}
.child-card .child-grid {margin-top:14px;}
.child-card .select-field,.child-card .action-chip,.child-sheet .sheet-close,.child-sheet .child-option {min-height:44px;}
.child-sheet .child-option {width:100%;text-align:left;background:white;border-radius:0;}
.child-sheet .sheet-close {padding:0 14px;border-radius:12px;background:#f1f6ef;}

.hero-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16rpx;
  margin-bottom: 18rpx;
}

.hero-copy {
  flex: 1;
  min-width: 0;
}

.title-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.title {
  font-size: 44rpx;
  font-weight: 850;
  color: #1d3557;
  line-height: 1.2;
}

.spark {
  position: absolute;
  color: #f0b429;
  font-size: 18rpx;
  line-height: 1;
}

.spark.a {
  top: -2rpx;
  right: -22rpx;
}

.spark.b {
  top: 18rpx;
  right: -36rpx;
  font-size: 14rpx;
}

.slogan {
  display: block;
  margin-top: 8rpx;
}

.home-pill {
  flex: none;
  max-width: 280rpx;
  padding: 14rpx 22rpx;
  border-radius: 999rpx;
  background: #e8f7f0;
  color: #249672;
  font-size: 22rpx;
  font-weight: 750;
  white-space: nowrap;
}

.child-card {
  margin-bottom: 18rpx;
  padding: 18rpx 20rpx;
}

.child-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  align-items: center;
}

.book-picker, .child-grid .hint { grid-column: 1 / -1; min-width: 0; }
.book-picker { grid-row: 1; }
.child-grid .hint { grid-row: 2; font-size: 13px; line-height: 1.5; }
.switch-picker, .add-chip { grid-row: 3; min-width: 0; }
.switch-picker { grid-column: 1; }
.add-chip { grid-column: 2; }

.select-field {
  height: 56rpx;
  padding: 0 16rpx;
  border-radius: 16rpx;
  border: 2rpx solid #e6eee9;
  background: #fbfcfa;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10rpx;
  box-sizing: border-box;
}

.time-select {
  min-height: 44px;
  min-width: 88px;
}

.muted-field {
  color: #8a94a6;
  font-size: 24rpx;
}

.select-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 14px;
  color: #1d3557;
  font-weight: 650;
}

.chevron {
  color: #8a94a6;
  font-size: 14px;
  flex-shrink: 0;
}

.action-chip {
  min-width: 0;
  width: 100%;
  height: 52rpx;
  padding: 0 18rpx;
  border-radius: 999rpx;
  border: 2rpx solid #c9e8da;
  background: #fff;
  color: #249672;
  font-size: 14px;
  font-weight: 750;
  display: flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  box-sizing: border-box;
}

.sheet-mask {
  position: fixed;
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  z-index: 1000;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  background: rgba(29, 53, 87, 0.36);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.child-sheet {
  width: 100%;
  max-height: 70vh;
  background: #fff;
  border-radius: 28rpx 28rpx 0 0;
  padding: 24rpx 24rpx calc(24rpx + env(safe-area-inset-bottom));
  box-sizing: border-box;
  overflow-y: auto;
  overscroll-behavior-y: contain;
  -webkit-overflow-scrolling: touch;
}

.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12rpx;
}

.sheet-title {
  font-size: 30rpx;
  font-weight: 800;
  color: #1d3557;
}

.sheet-close {
  color: #6b7c8f;
  font-size: 24rpx;
  padding: 8rpx 4rpx;
}

.child-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16rpx;
  padding: 22rpx 8rpx;
  border-bottom: 2rpx solid #eef3f0;
}

.child-option:last-child {
  border-bottom: none;
}

.child-option-main {
  min-width: 0;
  flex: 1;
}

.child-option-name {
  display: block;
  font-size: 30rpx;
  font-weight: 750;
  color: #1d3557;
  margin-bottom: 4rpx;
}

.child-current {
  flex-shrink: 0;
  height: 40rpx;
  padding: 0 14rpx;
  border-radius: 999rpx;
  background: #e8f7f0;
  color: #249672;
  font-size: 20rpx;
  font-weight: 750;
  line-height: 40rpx;
}

.child-pick {
  flex-shrink: 0;
  color: #8a94a6;
  font-size: 24rpx;
}

.sheet-empty {
  padding: 32rpx 8rpx;
  text-align: center;
}

.section-head {
  display: flex;
  align-items: center;
  gap: 12rpx;
  margin: 8rpx 0 14rpx;
}

.section-title {
  font-size: 30rpx;
  font-weight: 800;
  color: #1d3557;
}

.overview {
  display: flex;
  align-items: stretch;
  gap: 0;
  padding: 22rpx 8rpx;
  margin-bottom: 16rpx;
}

.stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8rpx;
  text-align: center;
  min-width: 0;
}

.divider {
  width: 2rpx;
  margin: 12rpx 0;
  background: #eef2f0;
  flex: none;
}

.icon-slot {
  width: 40rpx;
  height: 40rpx;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 30rpx;
  line-height: 1;
}

.stat-label {
  height: 32rpx;
  line-height: 32rpx;
  font-size: 22rpx;
  color: #8a94a6;
}

.num-row {
  min-height: 48rpx;
  display: flex;
  align-items: baseline;
  justify-content: center;
  gap: 2rpx;
}

.num {
  font-size: 40rpx;
  font-weight: 850;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.num-unit {
  font-size: 13px;
  font-weight: 750;
  line-height: 1;
}

.num.green,
.num-unit.green {
  color: #2eb086;
}

.num.orange,
.num-unit.orange {
  color: #e39b2c;
}

.trail {
  margin-bottom: 16rpx;
}

.row-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
}

.row-between {flex-wrap:wrap;}
.link, .auth-left {
  color: #086c57;
  font-weight: 750;
  font-size: 13px;
  line-height: 1.45;
  min-height: 44px;
  margin: 0;
  padding: 0;
  background: transparent;
  white-space: nowrap;
}
.link::after, .auth-left::after {border:0;}
.link {display:flex;align-items:center;}
.empty-week {display:block;line-height:1.65;color:#48616a;font-size:14px;margin:4px 0 8px;}
.week-evidence {margin-bottom: 16rpx;}
.trail-body {margin-top:14px;}
.chart {display:flex;align-items:flex-end;gap:2px;}
.chart-col {min-width:0; flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;}
.bar-num {font-size:13px;font-weight:700;color:#1d3557;}
.day {font-size:clamp(11px,3vw,14px);color:#48616a;white-space:nowrap;}
.total-box {display:inline-flex;gap:8px;align-items:baseline;margin-top:14px;padding:6px 12px;border-radius:12px;background:#e8f7f0;color:#075e4e;}
.total-label {font-size:13px;}
.total-num {font-size:18px;font-weight:800;}

.remind {
  margin-bottom: 16rpx;
}

.switch-row,
.time-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 18rpx;
}

.switch-label {
  font-size: 14px;
  font-weight: 750;
  color: #1d3557;
}

.tip-line {
  display: block;
  margin-top: 14rpx;
}

.auth-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12rpx;
  margin-top: 16rpx;
}

.auth-left {
  display: flex;
  align-items: center;
  gap: 8rpx;
  min-width: 0;
  flex: 1;
}

.wx {
  font-size: 26rpx;
}

.info {
  color: #a0aab8;
  font-size: 22rpx;
}

.setup-chip {
  flex: none;
  margin: 0;
  min-width: 92px;
  min-height: 44px;
  padding: 0 22rpx;
  border-radius: 999rpx;
  border: 2rpx solid #c9e8da;
  background: #fff;
  color: #086c57;
  font-size: 14px;
  font-weight: 750;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
}

.setup-chip[disabled] {
  opacity: 0.55;
  pointer-events: none;
}

.tip {
  display: flex;
  gap: 24rpx;
  align-items: center;
  background: transparent;
  margin: 8rpx 4rpx 20rpx;
  padding: 0;
}

.tip-art {
  width: 200rpx;
  height: 200rpx;
  border-radius: 28rpx;
  background: transparent;
  flex-shrink: 0;
}

.tip-copy {
  flex: 1;
  min-width: 0;
}

.tip-title {
  display: block;
  font-weight: 800;
  margin-bottom: 6rpx;
}


.action {
  margin-top: 20rpx;
}

.logout {
  margin-top: 8rpx;
  margin-bottom: 24rpx;
}
.family-practice { display: flex; flex-direction: column; gap: 12rpx; }
.hero-row {flex-wrap:wrap;gap:8px;}
.home-pill:focus-visible {outline:3px solid #06745b; outline-offset:3px;}
.home-pill {margin:0;line-height:1.4;height:auto;border:none;min-height:44px;display:flex;align-items:center;font-size:13px;color:#075e4e;}
.child-card {background:linear-gradient(118deg,#dcf8ec,#fffdf4);border-color:#bddfd3;}
.child-card .profile-name {overflow-wrap:anywhere;line-height:1.35;font-size:clamp(22px,5.8vw,31px);color:#124a42;}
.child-grid .action-chip,.child-grid .select-field {border-radius:13px;min-height:44px;color:#164b45;background:#fff;}
.child-grid .action-chip:not([disabled]):not(.add-chip) {background:#077761;color:white;}
.section-title {font-size:clamp(14px,3.65vw,19px);}
.overview .green {color:#076d58;}
.overview .orange {color:#a9580e;}
.stat-label {color:#485e69;font-size:clamp(12px,3.1vw,16px);}
.child-sheet .child-option {min-height:52px;}
.child-sheet .child-current {color:#075a47;}
.chart-bar {width:clamp(16px,4.5vw,30px);background:linear-gradient(#38b895,#087d66);border-radius:7px 7px 2px 2px;}
</style>
