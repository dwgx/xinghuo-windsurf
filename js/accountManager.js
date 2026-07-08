// accountManager.js - 账号管理模块
// 负责账号列表的加载、显示、添加、删除、导出等操作

/**
 * HTML 特殊字符转义，防止 XSS 注入
 * @param {string} str - 需要转义的字符串
 * @returns {string} 转义后的安全字符串
 */
function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 移除页面上的居中提示覆盖层
 */
function removeCenterOverlay() {
  const overlay = document.querySelector('.center-message-overlay');
  if (overlay) overlay.remove();
}

/**
 * 初始化 lucide 图标（支持限定作用域，避免全量 DOM 扫描）
 * @param {HTMLElement} [container] - 可选，限定初始化范围的容器元素
 */
function initIcons(container) {
  if (typeof lucide === 'undefined') return;
  if (container) {
    // 只初始化指定容器内的图标节点
    const nodes = container.querySelectorAll('[data-lucide]');
    if (nodes.length > 0) {
      lucide.createIcons({ nodes: Array.from(nodes) });
    }
  } else {
    lucide.createIcons();
  }
}

// ===================== 全局常量（集中管理颜色和分组配置） =====================

/**
 * 语义化颜色常量，统一管理全局配色
 * 修改此处即可影响所有引用位置
 */
const COLORS = {
  PRIMARY: '#007aff',     // 主色调（蓝）
  SUCCESS: '#34c759',     // 成功/正常（绿）
  WARNING: '#ff9500',     // 警告/中等（橙）
  DANGER: '#ff3b30',      // 危险/不足（红）
  EXPIRED: '#e74c3c',     // 过期（深红）
  PURPLE: '#5856d6',      // Enterprise 紫
  GRAY: '#999999',        // 禁用/未获取
  GRAY_SECONDARY: '#86868b', // 次要文本
  GRAY_LIGHT: '#8e8e93',  // 浅灰
  ICON_GRAY: '#6e6e73',   // 图标灰
  TEXT_DARK: '#1d1d1f',   // 主文本色
};

/**
 * 已知账号类型的基础配置（名称、颜色、标签、关键词匹配规则）
 * 新类型会自动识别并创建独立分组，无需在此硬编码
 */
const KNOWN_GROUP_CONFIG = {
  'Pro': { color: COLORS.PRIMARY, label: 'Pro', keyword: 'pro' },
  'Enterprise': { color: COLORS.PURPLE, label: 'Enterprise', keyword: 'enterprise' },
  'Teams': { color: COLORS.WARNING, label: 'Teams', keyword: 'team' },
  'Trial': { color: COLORS.SUCCESS, label: 'Trial', keyword: 'trial' },
  'Free': { color: COLORS.GRAY_LIGHT, label: 'Free', keyword: 'free' },
  'Other': { color: COLORS.GRAY, label: '其他', keyword: null },
};

/** 已知类型的默认渲染顺序（新类型会插在 Free 和 Other 之间） */
const KNOWN_GROUP_ORDER = ['Pro', 'Enterprise', 'Teams', 'Trial', 'Free'];

/** 动态类型自动分配的颜色池 */
const DYNAMIC_COLORS = [
  '#e91e63', // 粉红
  '#9c27b0', // 紫色
  '#00bcd4', // 青色
  '#ff5722', // 深橙
  '#795548', // 棕色
  '#607d8b', // 蓝灰
  '#4caf50', // 绿色
  '#ffc107', // 琥珀
];

/**
 * 根据实际账号数据动态构建分组配置和渲染顺序
 * @param {Array} accounts - 账号列表
 * @returns {{ groupConfig: object, groupOrder: string[], typeGroups: object }}
 */
function buildDynamicGroups(accounts) {
  // 收集所有实际出现的类型（去重、标准化）
  const typeSet = new Set();
  accounts.forEach(acc => {
    const rawType = (acc.type || '').trim();
    if (rawType && rawType !== '-') {
      typeSet.add(rawType);
    }
  });

  // 基于已知配置构建完整的 groupConfig
  const groupConfig = {};
  const groupOrder = [];
  const knownKeys = Object.keys(KNOWN_GROUP_CONFIG).filter(k => k !== 'Other');

  // 先加入已知类型（保持原有顺序）
  KNOWN_GROUP_ORDER.forEach(knownName => {
    groupConfig[knownName] = { ...KNOWN_GROUP_CONFIG[knownName] };
    groupOrder.push(knownName);
  });

  // 检测未匹配到已知类型的新类型
  let dynamicColorIdx = 0;
  const newTypeNames = [];
  typeSet.forEach(rawType => {
    const lower = rawType.toLowerCase();
    // 检查是否能匹配到任何已知类型
    const matchedKnown = knownKeys.find(k => KNOWN_GROUP_CONFIG[k].keyword && lower.includes(KNOWN_GROUP_CONFIG[k].keyword));
    if (!matchedKnown) {
      // 这是一个新类型，为其创建独立分组
      // 用首字母大写的原始类型名作为分组名
      const groupName = rawType.charAt(0).toUpperCase() + rawType.slice(1);
      if (!groupConfig[groupName]) {
        const color = DYNAMIC_COLORS[dynamicColorIdx % DYNAMIC_COLORS.length];
        dynamicColorIdx++;
        groupConfig[groupName] = {
          color: color,
          label: groupName,
          keyword: lower // 用小写全文匹配
        };
        newTypeNames.push(groupName);
      }
    }
  });

  // 新类型按字母排序，插入到 Free 之后、Other 之前
  newTypeNames.sort();
  newTypeNames.forEach(name => groupOrder.push(name));

  // 最后加入 Other 分组
  groupConfig['Other'] = { ...KNOWN_GROUP_CONFIG['Other'] };
  groupOrder.push('Other');

  // 初始化各分组的空数组
  const typeGroups = {};
  groupOrder.forEach(g => { typeGroups[g] = []; });

  // 将账号分配到对应分组
  accounts.forEach(acc => {
    const type = (acc.type || '').toLowerCase().trim();
    if (!type || type === '-') {
      typeGroups['Other'].push(acc);
      return;
    }
    // 按 groupOrder 顺序匹配关键词（已知类型优先匹配）
    const matched = groupOrder.find(g => groupConfig[g].keyword && type.includes(groupConfig[g].keyword));
    typeGroups[matched || 'Other'].push(acc);
  });

  return { groupConfig, groupOrder, typeGroups };
}

// ===================== 全局常量结束 =====================

const AccountManager = {
  // 记录最后一次点击的账号索引（用于Shift多选）
  lastClickedIndex: -1,

  // 当前分组筛选器，默认显示所有分组
  // 启动时从 localStorage 恢复上次用户选择，未选过则用 'all'；
  // 若该分组已被删除/重命名，updateGroupFilterSelect 会自动降级回 'all'
  currentGroupFilter: (function() {
    try { return localStorage.getItem('accountGroupFilter') || 'all'; } catch (e) { return 'all'; }
  })(),

  // 当前搜索关键词（实时搜索框），与分组筛选叠加生效
  currentSearchKeyword: '',

  /**
   * 保存自动获取偏好到配置文件
   * @param {string} type - 偏好类型：'manual' 或 'batch'
   * @param {object} preferences - 偏好设置 {autoGetToken, autoGetCredits}
   */
  async saveAutoGetPreferences(type, preferences) {
    try {
      // 先加载现有配置
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      let currentConfig = {};
      if (configResult.success && configResult.config) {
        currentConfig = configResult.config;
      }

      // 初始化 autoGetPreferences 对象
      if (!currentConfig.autoGetPreferences) {
        currentConfig.autoGetPreferences = {};
      }

      // 保存偏好设置
      currentConfig.autoGetPreferences[type] = preferences;

      // 保存到配置文件
      const saveResult = await window.ipcRenderer.invoke('save-windsurf-config', currentConfig);
      if (saveResult.success) {
        console.log(`✅ 自动获取偏好已保存 (${type}):`, preferences);
      } else {
        console.warn(`⚠️ 保存自动获取偏好失败 (${type}):`, saveResult.error);
      }
    } catch (error) {
      console.error('保存自动获取偏好失败:', error);
    }
  },

  /**
   * 加载自动获取偏好
   * @param {string} type - 偏好类型：'manual' 或 'batch'
   * @returns {object} 偏好设置 {autoGetToken, autoGetCredits}
   */
  async loadAutoGetPreferences(type) {
    try {
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      if (configResult.success && configResult.config && configResult.config.autoGetPreferences) {
        const preferences = configResult.config.autoGetPreferences[type];
        if (preferences) {
          console.log(`✅ 加载自动获取偏好 (${type}):`, preferences);
          return preferences;
        }
      }
    } catch (error) {
      console.error('加载自动获取偏好失败:', error);
    }

    // 返回默认偏好（都勾选）
    return { autoGetToken: true, autoGetCredits: true };
  },

  /**
   * 自动同步账号到插件共享目录
   * 在账号增删改后自动调用，静默执行不打扰用户
   */
  async autoSyncToPlugin() {
    try {
      console.log('[自动同步] 正在同步账号到插件共享目录...');
      const accountsResult = await window.ipcRenderer.invoke('get-accounts');
      if (!accountsResult.success || !accountsResult.accounts) {
        console.warn('[自动同步] 获取账号列表失败');
        return;
      }
      const result = await window.ipcRenderer.invoke('sync-accounts-to-plugin', accountsResult.accounts);
      if (result.success) {
        console.log(`[自动同步] 已同步 ${result.count} 个账号到插件`);
      } else {
        console.warn('[自动同步] 同步失败:', result.error);
      }
    } catch (error) {
      console.warn('[自动同步] 同步失败:', error.message);
    }
  },

  /**
   * 加载并显示账号列表
   */
  async loadAccounts() {
    console.log('开始加载账号列表...');
    // 保存当前选中的账号 ID，渲染完后恢复
    const previousSelectedIds = this.getSelectedAccountIds ? this.getSelectedAccountIds() : [];
    const result = await window.ipcRenderer.invoke('get-accounts');
    console.log('IPC 返回结果:', result);
    const accounts = result.success ? (result.accounts || []) : [];
    console.log('账号数量:', accounts.length);
    const listEl = document.getElementById('accountsList');

    if (!listEl) {
      console.error('找不到 accountsList 元素');
      return;
    }

    // 过滤掉无效账号（空对象或没有邮箱的）
    const validAccounts = accounts.filter(acc => acc && acc.email);
    // 保存当前账号列表引用（供邮箱点击打开详情用）
    this.currentAccounts = validAccounts;

    console.log('开始渲染', validAccounts.length, '个账号');

    // 动态构建分组（自动识别新类型，不再硬编码）
    const { groupConfig, groupOrder, typeGroups } = buildDynamicGroups(validAccounts);

    // 统计信息
    let totalCount = validAccounts.length;
    let activeCount = 0;
    let warningCount = 0;
    let expiredCount = 0;

    // 判断 Token 状态（优先检查 idToken，因为刷新积分只需要 idToken）
    function getTokenStatus(account) {
      // 如果既没有 apiKey 也没有 idToken，则未获取
      if (!account || (!account.apiKey && !account.idToken)) {
        return { text: '未获取 Token', color: COLORS.GRAY, valid: false };
      }

      // 判断是否是 Devin 原生 Token
      const isDevinToken = account.idToken && (account.idToken.startsWith('auth1_') || account.idToken.startsWith('devin-session-token$'));

      // 对于 Devin 原生 Token，不需要 apiKey 也是完整的
      if (isDevinToken) {
        return { text: 'Token 正常', color: COLORS.SUCCESS, valid: true };
      }

      // 有 idToken 但没有 apiKey（Windsurf RegisterUser 接口返回401的情况）
      if (account.idToken && !account.apiKey) {
        return { text: 'Token 可用', color: COLORS.PRIMARY, valid: true };
      }
      // 有 apiKey 但没有 refreshToken
      if (!account.refreshToken) {
        return { text: 'Token 不完整', color: COLORS.WARNING, valid: false };
      }
      // 完整的 Token
      return { text: 'Token 正常', color: COLORS.SUCCESS, valid: true };
    }

    // 构造表头
    let html = `
      <div class="account-item header">
        <div class="acc-col acc-col-checkbox">
          <input type="checkbox" id="selectAllAccounts" title="全选/取消全选" onchange="AccountManager.toggleSelectAll(event)">
        </div>
        <div class="acc-col acc-col-index">ID</div>
        <div class="acc-col acc-col-email">邮箱</div>
        <div class="acc-col acc-col-type">类型</div>
        <div class="acc-col acc-col-overage">余额</div>
        <div class="acc-col acc-col-daily-quota">日配额</div>
        <div class="acc-col acc-col-weekly-quota">周配额</div>

        <div class="acc-col acc-col-expiry">到期时间</div>
        <div class="acc-col acc-col-status">Token</div>
        <div class="acc-col acc-col-note">备注</div>
        <div class="acc-col acc-col-actions">操作</div>
      </div>
    `;

    // 如果没有账号，显示空提示
    if (validAccounts.length === 0) {
      html += `<div class="empty-account-tip" style="text-align:center; color:#999; padding:40px;">暂无账号</div>`;
    }

    // 分组颜色配置（已由 buildDynamicGroups 动态生成）

    // 渲染单个账号行的函数（groupName 用于标识所属分组）
    const renderAccountRow = (acc, index, groupName) => {
      const expiry = this.calculateExpiry(acc.createdAt, acc.expiresAt);
      const tokenStatus = getTokenStatus(acc);

      // 统计分类（只有有 expiresAt 时才统计到期状态）
      if (acc.expiresAt) {
        if (expiry.isExpired) {
          expiredCount++;
        } else if (expiry.daysLeft <= 3) {
          warningCount++;
          activeCount++;
        } else {
          activeCount++;
        }
      } else {
        activeCount++;
      }

      const expiryText = acc.expiresAt && expiry.expiryDate
        ? expiry.expiryDate.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })
        : '-';

      const tokenStatusText = tokenStatus.text;
      const tokenStatusColor = tokenStatus.color;
      const safePassword = acc.password || '';
      const accountType = acc.type || '-';
      // Pro 试用资格状态（学习 chaogei v1.7.6，色值 #E6A23C）：作为 status 列的第四态
      // 优先级：冻结 > 待重置 > 试用资格 > Token 状态
      // 仅 'eligible' 才参与 status 列显示，其他态保持原 Token 状态
      const isProTrialEligible = (acc.proTrialEligible === 'eligible');
      // 手动冻结状态：只读展示，冻结/解冻的唯一控制面是插件面板，主软件不提供操作入口
      const isFrozen = !!acc.manualFrozen;
      // 待重置状态：日/周配额耗尽（≤5%）且重置时间未到。阈值与插件 accountHealth.switchThreshold 保持一致
      // 时间戳 dailyQuotaResetAtUnix/weeklyQuotaResetAtUnix 已通过共享 accounts.json 持久化（QUOTA_FIELDS 白名单内）
      const QUOTA_RESET_THRESHOLD = 5;
      const nowSec = Math.floor(Date.now() / 1000);
      const dailyWaiting = typeof acc.dailyQuotaRemainingPercent === 'number'
        && acc.dailyQuotaRemainingPercent <= QUOTA_RESET_THRESHOLD
        && !!acc.dailyQuotaResetAtUnix
        && acc.dailyQuotaResetAtUnix > nowSec;
      const weeklyWaiting = typeof acc.weeklyQuotaRemainingPercent === 'number'
        && acc.weeklyQuotaRemainingPercent <= QUOTA_RESET_THRESHOLD
        && !!acc.weeklyQuotaResetAtUnix
        && acc.weeklyQuotaResetAtUnix > nowSec;
      const isWaitingReset = dailyWaiting || weeklyWaiting;
      // 计算待重置倒计时（取最近一个 reset 时间）
      let waitingResetCountdown = '';
      let waitingResetTooltip = '';
      if (isWaitingReset) {
        const resetCandidates = [];
        if (dailyWaiting) resetCandidates.push({ at: acc.dailyQuotaResetAtUnix, label: '日配额' });
        if (weeklyWaiting) resetCandidates.push({ at: acc.weeklyQuotaResetAtUnix, label: '周配额' });
        resetCandidates.sort((a, b) => a.at - b.at);
        waitingResetCountdown = this.formatQuotaResetTime(resetCandidates[0].at);
        waitingResetTooltip = resetCandidates
          .map(c => `${c.label}已耗尽，${this.formatQuotaResetTime(c.at)} 后重置`)
          .join(' / ');
      }
      // 行级状态 class（用于左侧彩条）：冻结和待重置可并存，渐变彩条由 CSS 处理
      const itemStatusClasses = [];
      if (isFrozen) itemStatusClasses.push('is-frozen');
      if (isWaitingReset) itemStatusClasses.push('is-waiting-reset');
      const itemExtraClass = itemStatusClasses.length ? ' ' + itemStatusClasses.join(' ') : '';
      // status 列渲染：冻结 > 待重置 > 试用资格 > Token 状态（四态优先级）
      // 第四态「试用资格」：当账号 Token 正常且通过 CheckProTrialEligibility 检查时显示
      let statusCellHtml;
      if (isFrozen) {
        statusCellHtml = `<div class="acc-col acc-col-status" title="已由插件冻结，自动切号会跳过此账号。解冻请到插件面板操作" style="color:#1890ff;font-weight:600;">❄️ 冻结</div>`;
      } else if (isWaitingReset) {
        statusCellHtml = `<div class="acc-col acc-col-status" title="${escapeHtml(waitingResetTooltip)}" style="color:#ff9500;font-weight:600;">⏱ ${escapeHtml(waitingResetCountdown)}</div>`;
      } else if (isProTrialEligible) {
        // 学习 chaogei v1.7.6 的橙色 #E6A23C 试用资格徽章；status 列固定 70px，能完整容下"试用资格"4字
        statusCellHtml = `<div class="acc-col acc-col-status" title="Windsurf 检查通过：此账号可以申请 Pro 试用" style="color:#E6A23C;font-weight:600;font-size:11px;">🏆 试用资格</div>`;
      } else {
        statusCellHtml = `<div class="acc-col acc-col-status" style="color:${tokenStatusColor};">${tokenStatusText}</div>`;
      }
      // 新版配额数据
      // 有效配额逻辑：周配额是上限约束，周配额耗尽则日配额再高也无意义
      // 当周配额耗尽时，日配额也应显示耗尽；日配额耗尽不反向改周配额
      let rawDaily = acc.dailyQuotaRemainingPercent;
      let rawWeekly = acc.weeklyQuotaRemainingPercent;
      // 有配额元数据（resetAt/billingStrategy=quota）说明曾成功查过，null 视为 0（已耗尽）
      const _bs = acc.billingStrategy;
      const _hasQuotaMeta = !!acc.dailyQuotaResetAtUnix || !!acc.weeklyQuotaResetAtUnix
          || _bs === 'quota' || _bs === 'BILLING_STRATEGY_QUOTA' || _bs === 2;
      if (_hasQuotaMeta) {
        if (rawDaily === undefined || rawDaily === null) rawDaily = 0;
        if (rawWeekly === undefined || rawWeekly === null) rawWeekly = 0;
      }
      const hasDailyData = rawDaily !== undefined && rawDaily !== null;
      const hasWeeklyData = rawWeekly !== undefined && rawWeekly !== null;
      // 当周配额耗尽（≤0）时，日配额也视为耗尽（显示 0%）
      const effectiveDaily = (hasDailyData && hasWeeklyData && rawWeekly <= 0) ? 0 : rawDaily;
      const effectiveWeekly = rawWeekly;
      const dailyQuota = hasDailyData ? effectiveDaily + '%' : '-';
      const weeklyQuota = hasWeeklyData ? effectiveWeekly + '%' : '-';
      const quotaResetText = this.formatQuotaResetTime(acc.dailyQuotaResetAtUnix);
      // 配额百分比颜色（使用有效值着色）
      const dailyQuotaColor = this.getQuotaColor(effectiveDaily);
      const weeklyQuotaColor = this.getQuotaColor(effectiveWeekly);
      const maskedPassword = '••••••';

      const accountGroup = acc.group || '默认分组';

      // 破甲已完成角标：account.devinAutomation 由 DevinAutomation._markArmorBroken 写入
      // 命中条件：本次破甲成功 / 远程检测到此前已破 / 账号本来就有额度
      // 视觉极轻量（紫蓝渐变 ⚡），hover 显示来源、时间、额度，下次批量破甲会自动跳过
      const armor = acc.devinAutomation;
      const isArmorBroken = !!(armor && armor.completed);
      let armorBadgeHtml = '';
      if (isArmorBroken) {
        const armorTime = armor.completedAt
          ? new Date(armor.completedAt).toLocaleString('zh-CN', { hour12: false })
          : '-';
        const armorSourceText = armor.source === 'success' ? '本次破甲成功'
          : armor.source === 'detected' ? '检测到此前已破过'
          : armor.source === 'has_balance' ? '账号本来就有额度'
          : '已记录';
        const armorAmountText = Number.isFinite(armor.afterOverageMicros)
          ? '$' + (armor.afterOverageMicros / 1000000).toFixed(2)
          : '-';
        const armorTooltip = `已破甲｜${armorSourceText}\n标记时间：${armorTime}\n额度：${armorAmountText}\n下次批量破甲会自动跳过`;
        armorBadgeHtml = `<span class="armor-broken-badge" title="${escapeHtml(armorTooltip)}" style="display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;background:linear-gradient(135deg,#8B5CF6,#6366F1);color:#fff;border-radius:3px;font-size:9px;font-weight:600;margin-right:4px;flex-shrink:0;vertical-align:middle;cursor:help;">⚡</span>`;
      }

      // 额外余额标签（独立列：>0 绿色，<0 红色，=0 灰色）
      const _overageMicros = acc.overageBalanceMicros;
      const _overageUsd = (typeof _overageMicros === 'number' && isFinite(_overageMicros))
        ? _overageMicros / 1000000 : 0;
      const _overageColor = _overageUsd > 0 ? '#16a085' : _overageUsd < 0 ? '#e74c3c' : '#8e8e93';
      const _overageBg = _overageUsd > 0 ? 'rgba(22,160,133,0.12)' : _overageUsd < 0 ? 'rgba(231,76,60,0.10)' : 'rgba(142,142,147,0.10)';
      const _overageSign = _overageUsd < 0 ? '-$' : '$';
      const overageBadgeHtml = `<span style="display:inline-block;padding:1px 4px;background:${_overageBg};color:${_overageColor};font-size:10px;font-weight:600;border-radius:3px;" title="额外余额">${_overageSign}${Math.abs(_overageUsd).toFixed(2)}</span>`;
      const overageTooltipLine = `&#10;额外余额: ${_overageSign}${Math.abs(_overageUsd).toFixed(2)}`;

      return `
        <div class="account-item${itemExtraClass}" data-id="${escapeHtml(acc.id)}" data-email="${escapeHtml(acc.email)}" data-password="${escapeHtml(safePassword)}" data-group="${escapeHtml(groupName)}" data-account-group="${escapeHtml(accountGroup)}">
          <div class="acc-col acc-col-checkbox">
            <input type="checkbox" class="account-checkbox" data-account-id="${escapeHtml(acc.id)}" data-account-email="${escapeHtml(acc.email)}" data-group="${escapeHtml(groupName)}" onchange="AccountManager.updateSelectAllState()">
          </div>
          <div class="acc-col acc-col-index">${index}</div>
          <div class="acc-col acc-col-email" onclick="AccountManager.openDetailByEmail(event, '${escapeHtml(acc.id)}')" title="点击查看详情: ${escapeHtml(acc.email)}" style="cursor:pointer;">${armorBadgeHtml}${escapeHtml(acc.email || '')}</div>
          <div class="acc-col acc-col-type">${escapeHtml(accountType || '-')}</div>
          <div class="acc-col acc-col-overage">${overageBadgeHtml}</div>
          <div class="acc-col acc-col-daily-quota" title="日配额剩余: ${dailyQuota}&#10;Prompt上限: ${acc.availablePromptCredits || '-'}&#10;Flow上限: ${acc.availableFlowCredits || '-'}&#10;月度Prompt: ${acc.monthlyPromptCredits || '-'}&#10;月度Flow: ${acc.monthlyFlowCredits || '-'}&#10;计费策略: ${(acc.billingStrategy || '-').replace('BILLING_STRATEGY_', '')}${overageTooltipLine}">${this.renderQuotaBar(effectiveDaily, dailyQuotaColor)}</div>
          <div class="acc-col acc-col-weekly-quota" title="周配额剩余: ${weeklyQuota}&#10;Prompt上限: ${acc.availablePromptCredits || '-'}&#10;Flow上限: ${acc.availableFlowCredits || '-'}&#10;月度Prompt: ${acc.monthlyPromptCredits || '-'}&#10;月度Flow: ${acc.monthlyFlowCredits || '-'}">${this.renderQuotaBar(effectiveWeekly, weeklyQuotaColor)}</div>

          <div class="acc-col acc-col-expiry">${expiryText}</div>
          ${statusCellHtml}
          <div class="acc-col acc-col-note" onclick="AccountManager.editNote('${escapeHtml(acc.id)}', event)" title="点击编辑备注">
            <span class="group-tag" style="display: inline-block; padding: 1px 6px; background: rgba(0, 122, 255, 0.1); color: #007aff; font-size: 10px; border-radius: 4px; margin-right: 4px;">${escapeHtml(accountGroup)}</span>
            <span class="note-text">${escapeHtml(acc.note || '-')}</span>
          </div>
          <div class="acc-col acc-col-actions">
            <button class="acc-btn-icon" data-tooltip="更多操作" onclick="AccountManager.showMoreMenu(event, '${escapeHtml(acc.id)}')">
              <i data-lucide="more-horizontal" style="width: 16px; height: 16px; color: #6e6e73;"></i>
            </button>
          </div>
        </div>
      `;
    };

    // 按分组顺序渲染账号（动态生成的顺序）

    groupOrder.forEach(groupName => {
      const accounts = typeGroups[groupName];
      if (accounts.length > 0) {
        const config = groupConfig[groupName];
        // 添加分组标题（带分组全选复选框）
        html += `
          <div class="account-group-header" data-group="${groupName}" style="display: flex; align-items: center; gap: 8px; padding: 6px 12px; background: linear-gradient(to right, ${config.color}15, transparent); border-left: 3px solid ${config.color}; margin: 0 0 0 0; font-size: 13px; font-weight: 500; color: ${config.color};">
            <input type="checkbox" class="group-select-all" data-group="${groupName}" title="全选/取消全选 ${config.label} 账号" onchange="AccountManager.toggleGroupSelectAll(event, '${groupName}')" style="cursor: pointer; width: 14px; height: 14px;">
            <span>${config.label}</span>
            <span style="font-weight: 400; color: #8e8e93; font-size: 12px;">(${accounts.length})</span>
          </div>
        `;
        // 渲染该分组的账号，每个分组内部序号从1开始
        accounts.forEach((acc, index) => {
          html += renderAccountRow(acc, index + 1, groupName);
        });
      }
    });

    listEl.innerHTML = html;

    // 初始化Lucide图标（仅扫描列表容器内的新节点，避免全 DOM 扫描）
    if (typeof lucide !== 'undefined') {
      // 使用 requestAnimationFrame 确保在下一帧渲染
      requestAnimationFrame(() => {
        const nodes = listEl.querySelectorAll('[data-lucide]');
        if (nodes.length > 0) {
          lucide.createIcons({ nodes: Array.from(nodes) });
        }
        console.log('图标初始化完成');
      });
    }

    // 恢复之前选中的复选框状态
    if (previousSelectedIds.length > 0) {
      const idSet = new Set(previousSelectedIds);
      document.querySelectorAll('.account-checkbox').forEach(cb => {
        if (idSet.has(cb.getAttribute('data-account-id'))) {
          cb.checked = true;
        }
      });
    }
    // 初始化全选复选框状态
    this.updateSelectAllState();

    // 绑定右键菜单（事件代理，仅在父容器上绑定一次）
    if (!listEl._contextMenuBound) {
      listEl._contextMenuBound = true;
      listEl.addEventListener('contextmenu', (e) => {
        const row = e.target.closest('.account-item:not(.header)');
        if (!row) return;
        e.preventDefault();
        // 使用 data-email 属性获取原始邮箱,避免复制后文本变化的问题
        const email = row.getAttribute('data-email');
        const account = this.currentAccounts && this.currentAccounts.find(acc => acc.email === email);
        if (account) {
          this.showAccountContextMenu(e, account);
        }
      });
    }

    // 绑定账号行点击事件（支持Ctrl+点击和Shift+点击多选）
    this.bindRowClickEvents();

    // 更新统计信息 - 显示顶部信息行
    const topInfoRow = document.getElementById('topInfoRow');
    if (topInfoRow) topInfoRow.style.display = 'flex';
    const totalEl = document.getElementById('totalCount');
    const activeEl = document.getElementById('activeCount');
    const warningEl = document.getElementById('warningCount');
    const expiredEl = document.getElementById('expiredCount');
    if (totalEl) totalEl.textContent = totalCount;
    if (activeEl) activeEl.textContent = activeCount;
    if (warningEl) warningEl.textContent = warningCount;
    if (expiredEl) expiredEl.textContent = expiredCount;

    // 更新分组筛选下拉框
    this.updateGroupFilterSelect(validAccounts);

    // 重新应用当前的分组筛选状态（保持用户选择的分组不变）
    if (this.currentGroupFilter && this.currentGroupFilter !== 'all') {
      this.filterByGroup(this.currentGroupFilter);
    }

    // 重新应用当前的搜索关键词（刷新列表后保持搜索状态）
    if (this.currentSearchKeyword) {
      this.applySearchFilter(this.currentSearchKeyword);
    } else {
      // 无搜索时同步隐藏清空按钮
      const clearBtn = document.getElementById('accountSearchClearBtn');
      if (clearBtn) clearBtn.style.display = 'none';
    }
  },

  /**
   * 计算账号到期时间
   * 优先使用 API 返回的 expiresAt，否则根据创建时间计算（13天）
   */
  calculateExpiry(createdAt, expiresAt) {
    let expiry;

    // 优先使用 API 返回的到期时间
    if (expiresAt) {
      expiry = new Date(expiresAt);
    } else if (createdAt) {
      // 如果没有 expiresAt，根据创建时间计算（13天）
      const created = new Date(createdAt);
      expiry = new Date(created);
      expiry.setDate(expiry.getDate() + 13);
    } else {
      // 没有任何时间信息
      return {
        expiryDate: null,
        daysLeft: 0,
        isExpired: true,
        expiryText: '已到期',
        expiryColor: COLORS.EXPIRED
      };
    }

    const now = new Date();
    const diffTime = expiry - now;
    const daysLeft = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    const isExpired = daysLeft <= 0;

    return {
      expiryDate: expiry,
      daysLeft,
      isExpired,
      expiryText: isExpired ? '已到期' : `剩余${daysLeft}天`,
      expiryColor: isExpired ? COLORS.EXPIRED : (daysLeft <= 3 ? COLORS.WARNING : COLORS.PRIMARY)
    };
  },

  /**
   * 格式化配额刷新时间为倒计时（如 "2h30m" 或 "已刷新"）
   * @param {string|number} unixTimestamp - Unix时间戳（秒）
   * @returns {string} 格式化的倒计时文本
   */
  formatQuotaResetTime(unixTimestamp) {
    if (!unixTimestamp) return '-';
    const resetTime = parseInt(unixTimestamp) * 1000; // 转毫秒
    const now = Date.now();
    const diff = resetTime - now;

    if (diff <= 0) return '已刷新';

    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));

    if (hours > 24) {
      const days = Math.floor(hours / 24);
      return `${days}天${hours % 24}h`;
    }
    if (hours > 0) {
      return `${hours}h${minutes}m`;
    }
    return `${minutes}m`;
  },

  /**
   * 根据配额剩余百分比返回颜色
   * @param {number} percent - 百分比（0~100）
   * @returns {string} 颜色值
   */
  getQuotaColor(percent) {
    if (percent === undefined || percent === null) return COLORS.GRAY_SECONDARY;
    if (percent >= 60) return COLORS.SUCCESS;   // 绿色 - 充足
    if (percent >= 30) return COLORS.WARNING;   // 橙色 - 中等
    return COLORS.DANGER;                       // 红色 - 不足
  },

  /**
   * 根据配额百分比返回进度条颜色类名
   * @param {number} percent - 百分比（0~100）
   * @returns {string} CSS 类名
   */
  getQuotaBarClass(percent) {
    if (percent === undefined || percent === null) return '';
    if (percent <= 0) return 'qb-depleted';   // 耗尽
    if (percent >= 60) return 'qb-green';     // 充足
    if (percent >= 30) return 'qb-orange';    // 中等
    return 'qb-red';                          // 不足
  },

  /**
   * 渲染配额进度条 HTML
   * @param {number|undefined} percent - 百分比（0~100）
   * @param {string} color - 文字颜色
   * @returns {string} 进度条 HTML
   */
  renderQuotaBar(percent, color) {
    // 无数据时显示横杠
    if (percent === undefined || percent === null) return '-';
    const barClass = this.getQuotaBarClass(percent);
    const isDepleted = percent <= 0;
    const trackClass = isDepleted ? 'quota-bar qb-depleted-track' : 'quota-bar';
    const fillWidth = isDepleted ? 100 : Math.min(100, Math.max(0, percent));
    return `<div class="quota-bar-wrap">`
      + `<div class="${trackClass}"><div class="quota-bar-fill ${barClass}" style="width:${fillWidth}%"></div></div>`
      + `<span class="quota-pct" style="color:${color}">${percent}%</span>`
      + `</div>`;
  },

  /**
   * 将 Unix 时间戳（秒）格式化为本地时间字符串
   * @param {string|number} unixTimestamp - Unix时间戳（秒）
   * @returns {string} 本地时间字符串
   */
  formatUnixTimestamp(unixTimestamp) {
    if (!unixTimestamp) return '-';
    const date = new Date(parseInt(unixTimestamp) * 1000);
    return date.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  },

  /**
   * 显示添加账号表单
   */
  async showAddAccountForm() {
    const modal = document.getElementById('addAccountModal');
    if (modal) {
      modal.classList.add('active');

      // 加载并应用保存的复选框偏好
      const preferences = await this.loadAutoGetPreferences('manual');
      const autoGetTokenCheckbox = document.getElementById('autoGetTokenManual');
      const autoGetCreditsCheckbox = document.getElementById('autoGetCreditsManual');

      if (autoGetTokenCheckbox) {
        autoGetTokenCheckbox.checked = preferences.autoGetToken;
      }
      if (autoGetCreditsCheckbox) {
        autoGetCreditsCheckbox.checked = preferences.autoGetCredits;
      }

      // 渲染分组选择器（每次打开重新加载，反映最新分组列表）
      await this._renderGroupSelectorInto('manualGroupSelectContainer', 'manual', { withAddButton: true });

      // 聚焦到邮箱输入框
      setTimeout(() => {
        const emailInput = document.getElementById('manualEmail');
        if (emailInput) emailInput.focus();
      }, 100);
    }
  },

  /**
   * 隐藏添加账号表单
   */
  hideAddAccountForm() {
    const modal = document.getElementById('addAccountModal');
    if (modal) modal.classList.remove('active');

    // 清空输入框（安全检查）
    const emailInput = document.getElementById('manualEmail');
    const passwordInput = document.getElementById('manualPassword');
    if (emailInput) emailInput.value = '';
    if (passwordInput) passwordInput.value = '';
    const apiKeyInput = document.getElementById('manualApiKey');
    if (apiKeyInput) apiKeyInput.value = '';
    const sessionTokenInput = document.getElementById('manualSessionToken');
    if (sessionTokenInput) sessionTokenInput.value = '';

    // 清空智能粘贴区
    const smartPasteInput = document.getElementById('manualSmartPasteInput');
    if (smartPasteInput) smartPasteInput.value = '';
    const smartPasteContent = document.getElementById('manualSmartPasteContent');
    if (smartPasteContent) smartPasteContent.style.display = 'none';
    const smartPasteHint = document.getElementById('manualSmartPasteHint');
    if (smartPasteHint) { smartPasteHint.style.display = 'none'; smartPasteHint.textContent = ''; }

    // 清空分组选择器，避免下次打开看到上次的旧分组列表残影
    const groupContainer = document.getElementById('manualGroupSelectContainer');
    if (groupContainer) groupContainer.innerHTML = '';
  },

  /**
   * 智能粘贴折叠区 toggle（万法识号 v2.7）
   */
  toggleManualSmartPaste() {
    const content = document.getElementById('manualSmartPasteContent');
    const icon = document.getElementById('manualSmartPasteToggleIcon');
    if (!content) return;
    const isHidden = content.style.display === 'none' || !content.style.display;
    content.style.display = isHidden ? 'block' : 'none';
    if (icon) {
      icon.style.transform = isHidden ? 'rotate(180deg)' : 'rotate(0deg)';
    }
    if (isHidden) {
      setTimeout(() => {
        const ta = document.getElementById('manualSmartPasteInput');
        if (ta) ta.focus();
      }, 50);
    }
  },

  /**
   * 智能粘贴 → 解析填充
   *   - 0 个：提示未识别
   *   - 1 个账号 + 0 token：填 manualEmail/manualPassword
   *   - 0 账号 + 1 token：填 manualSessionToken
   *   - 多账号/多 token：弹确认框，确认后调 importOpusCdkeysToAccountManager 批量入库 + 关闭弹窗
   */
  async applyManualSmartPaste() {
    const ta = document.getElementById('manualSmartPasteInput');
    const hint = document.getElementById('manualSmartPasteHint');
    const text = ta ? (ta.value || '').trim() : '';
    if (!text) {
      if (hint) {
        hint.style.display = 'block';
        hint.style.color = '#ff9500';
        hint.textContent = '请先粘贴账号文本';
      }
      return;
    }
    if (!window.AccountTextParser || typeof window.AccountTextParser.parseAccountText !== 'function') {
      if (hint) {
        hint.style.display = 'block';
        hint.style.color = '#ff3b30';
        hint.textContent = '万法识号未加载，无法解析';
      }
      return;
    }

    let parsed;
    try {
      parsed = window.AccountTextParser.parseAccountText(text);
    } catch (e) {
      if (hint) {
        hint.style.display = 'block';
        hint.style.color = '#ff3b30';
        hint.textContent = '解析失败: ' + (e && e.message);
      }
      return;
    }
    const accs = (parsed && parsed.accounts) || [];
    const tks = (parsed && parsed.tokens) || [];
    const total = accs.length + tks.length;

    if (total === 0) {
      if (hint) {
        hint.style.display = 'block';
        hint.style.color = '#ff9500';
        hint.textContent = '未识别到账号或 Token，请检查格式';
      }
      return;
    }

    // 单账号：填到下方邮箱+密码框
    if (accs.length === 1 && tks.length === 0) {
      const emailEl = document.getElementById('manualEmail');
      const passEl = document.getElementById('manualPassword');
      if (emailEl) emailEl.value = accs[0].email;
      if (passEl) passEl.value = accs[0].password;
      if (hint) {
        hint.style.display = 'block';
        hint.style.color = '#34c759';
        hint.textContent = `✓ 已填充：${accs[0].email}（点击下方"添加账号"完成入库）`;
      }
      // 折叠粘贴区，让用户看到邮箱/密码已填好
      this.toggleManualSmartPaste();
      return;
    }

    // 单 token：填到 Token 框
    if (accs.length === 0 && tks.length === 1) {
      const tokenEl = document.getElementById('manualSessionToken');
      if (tokenEl) tokenEl.value = tks[0];
      if (hint) {
        hint.style.display = 'block';
        hint.style.color = '#34c759';
        hint.textContent = `✓ 已填充 Token（点击下方"添加账号"完成入库）`;
      }
      this.toggleManualSmartPaste();
      return;
    }

    // 多账号/多 token：弹确认框 → 批量入库
    const summaryParts = [];
    if (accs.length > 0) summaryParts.push(`${accs.length} 个账号`);
    if (tks.length > 0) summaryParts.push(`${tks.length} 个 Token`);
    const summary = summaryParts.join(' + ');
    const confirmFn = (typeof showCustomConfirm === 'function')
      ? showCustomConfirm
      : (msg, opts) => Promise.resolve(window.confirm(msg));
    const confirmed = await confirmFn(
      `识别到 ${summary}，是否一键批量入库到当前分组？\n\n确认后会自动调用「添加账号 + 自动获取 Token/积分」流程，完成后关闭此弹窗。`,
      { type: 'info', title: '智能粘贴 — 批量入库' }
    );
    if (!confirmed) {
      if (hint) {
        hint.style.display = 'block';
        hint.style.color = '#86868b';
        hint.textContent = '已取消批量入库，可清空粘贴框重粘单条，或继续手动填写';
      }
      return;
    }

    // 读取当前分组（兜底"默认分组"）
    const groupSelect = document.getElementById('manualGroupSelect');
    const selectedGroup = (groupSelect && groupSelect.value) ? groupSelect.value : '默认分组';

    if (hint) {
      hint.style.display = 'block';
      hint.style.color = '#007aff';
      hint.textContent = `正在批量入库 ${summary}...`;
    }

    // 复用 importOpusCdkeysToAccountManager helper（已带万法识号 + add-account + auto-login）
    if (typeof importOpusCdkeysToAccountManager !== 'function') {
      if (hint) {
        hint.style.color = '#ff3b30';
        hint.textContent = '入库链路未就绪 (importOpusCdkeysToAccountManager 不可用)';
      }
      return;
    }
    try {
      const result = await importOpusCdkeysToAccountManager([text], selectedGroup);
      const ok = (result.successCount || 0) + (result.updatedCount || 0);
      const fail = result.failCount || 0;
      const parts = [];
      if (result.successCount > 0) parts.push(`${result.successCount} 新增`);
      if (result.updatedCount > 0) parts.push(`${result.updatedCount} 更新`);
      if (fail > 0) parts.push(`${fail} 失败`);
      const msg = parts.length > 0 ? parts.join('、') : '0 个';
      if (typeof showToast === 'function') {
        showToast(`智能粘贴入库完成：${msg}`, fail > 0 ? 'warning' : (ok > 0 ? 'success' : 'error'));
      } else if (typeof showCustomAlert === 'function') {
        showCustomAlert(`智能粘贴入库完成：${msg}`, fail > 0 ? 'warning' : (ok > 0 ? 'success' : 'error'));
      }
      // 关闭表单，刷新列表
      this.hideAddAccountForm();
      try { await this.loadAccounts(); } catch (_) {}
      try { if (this.autoSyncToPlugin) await this.autoSyncToPlugin(); } catch (_) {}
    } catch (e) {
      if (hint) {
        hint.style.color = '#ff3b30';
        hint.textContent = '批量入库异常: ' + (e && e.message);
      }
      console.error('[手动添加·智能粘贴] 批量入库异常:', e);
    }
  },

  /**
   * 手动添加账号
   */
  async addManualAccount() {
    const email = document.getElementById('manualEmail').value.trim();
    const password = document.getElementById('manualPassword').value;
    const sessionTokenInput = document.getElementById('manualSessionToken');
    const sessionToken = sessionTokenInput ? sessionTokenInput.value.trim() : '';
    const apiKeyInput = document.getElementById('manualApiKey');
    const apiKey = apiKeyInput ? apiKeyInput.value.trim() : '';

    // 获取复选框状态
    const autoGetToken = document.getElementById('autoGetTokenManual')?.checked || false;
    const autoGetCredits = document.getElementById('autoGetCreditsManual')?.checked || false;

    // 读取选中的分组（默认分组兜底）
    const manualGroupSelect = document.getElementById('manualGroupSelect');
    const selectedGroup = manualGroupSelect && manualGroupSelect.value ? manualGroupSelect.value : '默认分组';

    if (sessionToken) {
      if (!sessionToken.startsWith('devin-session-token$')) {
        showCustomAlert('Devin Session Token 必须以 devin-session-token$ 开头', 'warning');
        return;
      }
      
      // 显示验证中的提示
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('正在通过 Token 导入账号...', 'info', 0);
      }
      
      try {
        const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
          sessionToken,
          email: email || undefined, // 用户可以选填邮箱作为备注名
          group: selectedGroup
        });
        
        const overlay = document.querySelector('.center-message-overlay');
        if (overlay) overlay.remove();
        
        if (result.success) {
          this.hideAddAccountForm();
          this.loadAccounts();
          this.autoSyncToPlugin();
          if (typeof showCenterMessage === 'function') {
            showCenterMessage(`账号导入成功！积分: ${result.account.totalQuota || result.account.availablePromptCredits || '-'}`, 'success', 3000);
          }
        } else {
          showCustomAlert(`导入失败：${result.error}`, 'error');
        }
      } catch (e) {
        const overlay = document.querySelector('.center-message-overlay');
        if (overlay) overlay.remove();
        showCustomAlert(`导入异常：${e.message}`, 'error');
      }
      return;
    }

    if (!email || (!password && !email.includes('----'))) {
      showCustomAlert('请输入邮箱和密码，或提供 Devin Session Token（包含 ---- 的 GitHub 三段式账号可只填在账号框）', 'warning');
      return;
    }

    // 保存用户的复选框选择偏好到配置
    await this.saveAutoGetPreferences('manual', { autoGetToken, autoGetCredits });

    // 显示验证中的提示
    if (typeof showCenterMessage === 'function') {
      showCenterMessage('正在验证账号...', 'info', 0);
    }

    // 先验证账号是否真实存在（调用 Windsurf 官方接口）
    let verifyResult = { success: true }; // 默认通过
    // 如果是 GitHub 三段式账号，跳过 Firebase 验证
    if (!email.includes('----')) {
      try {
        verifyResult = await window.ipcRenderer.invoke('verify-account', { email, password });

        // 移除验证中提示
        const overlay = document.querySelector('.center-message-overlay');
        if (overlay) overlay.remove();

        if (!verifyResult.success) {
          // 验证失败，账号不存在或密码错误
          showCustomAlert(`账号验证失败：${verifyResult.error}\n\n请确认邮箱和密码是否正确，或该账号是否已在 Windsurf 注册。`, 'error');
          return;
        }

        console.log('[添加账号] 账号验证成功，继续添加...');
      } catch (verifyError) {
        // 移除验证中提示
        const overlay = document.querySelector('.center-message-overlay');
        if (overlay) overlay.remove();

        console.error('[添加账号] 验证出错:', verifyError);
        showCustomAlert(`账号验证失败：${verifyError.message}`, 'error');
        return;
      }
    } else {
      // 移除验证中提示 (GitHub 账号跳过验证)
      const overlay = document.querySelector('.center-message-overlay');
      if (overlay) overlay.remove();
      console.log('[添加账号] 识别为 GitHub 三段式账号，跳过初步验证...');
    }

    // 构建账号对象
    const accountData = {
      email,
      password,
      group: selectedGroup
    };

    // 如果有 API Key，添加到账号数据中
    if (apiKey) {
      accountData.apiKey = apiKey;
    }

    const result = await window.ipcRenderer.invoke('add-account', accountData);

    if (result.success) {
      this.hideAddAccountForm();
      this.loadAccounts();
      // 自动同步到插件
      this.autoSyncToPlugin();

      // 根据用户选择决定是否自动获取 Token 和积分
      if (autoGetToken || autoGetCredits) {
        if (typeof showCenterMessage === 'function') {
          const tasks = [];
          if (autoGetToken) tasks.push('Token');
          if (autoGetCredits) tasks.push('积分');
          showCenterMessage(`账号添加成功，正在获取${tasks.join('和')}...`, 'info', 0);
        }

        try {
          // 调用 IPC 自动登录获取 Token 和刷新积分
          const addedAccount = result.account;
          const autoLoginResult = await window.ipcRenderer.invoke('auto-login-and-refresh', {
            email: addedAccount.email,
            password: addedAccount.password,
            totpSecret: addedAccount.totpSecret,
            accountId: addedAccount.id,
            getToken: autoGetToken,
            getCredits: autoGetCredits
          });

          // 移除加载提示
          const overlay = document.querySelector('.center-message-overlay');
          if (overlay) overlay.remove();

          if (autoLoginResult.success) {
            // 刷新账号列表以显示最新数据
            await this.loadAccounts();
            if (typeof showCenterMessage === 'function') {
              const credits = autoLoginResult.credits !== undefined ? autoLoginResult.credits : '-';
              const planType = autoLoginResult.planName || autoLoginResult.type || '-';
              const tasks = [];
              if (autoGetToken) tasks.push('Token');
              if (autoGetCredits) tasks.push('积分');
              showCenterMessage(`账号添加成功！类型: ${planType}, 积分: ${credits} (已获取${tasks.join('和')})`, 'success', 3000);
            }
          } else {
            // 自动获取失败，但账号已添加成功
            console.warn('自动获取失败:', autoLoginResult.error);
            if (typeof showCenterMessage === 'function') {
              const tasks = [];
              if (autoGetToken) tasks.push('Token');
              if (autoGetCredits) tasks.push('积分');
              const errorDetail = autoLoginResult.error || '未知错误';
              showCenterMessage(`账号添加成功，${tasks.join('和')}获取失败: ${errorDetail}`, 'warning', 5000);
            }
          }
        } catch (autoLoginError) {
          console.error('自动获取失败:', autoLoginError);
          // 移除加载提示
          const overlay = document.querySelector('.center-message-overlay');
          if (overlay) overlay.remove();
          // 账号已添加成功，只是自动获取失败
          if (typeof showCenterMessage === 'function') {
            showCenterMessage('账号添加成功（自动获取失败，可手动刷新）', 'warning', 3000);
          }
        }
      } else {
        // 用户未勾选自动获取选项，仅显示账号添加成功
        if (typeof showCenterMessage === 'function') {
          showCenterMessage('账号添加成功', 'success', 2000);
        }
      }
    } else {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('添加失败: ' + result.error, 'error', 5000);
      } else {
        showCustomAlert('添加失败: ' + result.error, 'error');
      }
    }
  },

  /**
   * 删除账号
   */
  async deleteAccount(event) {
    event.stopPropagation();

    const btn = event.target.closest('button');
    if (!btn) {
      console.error('找不到删除按钮');
      return;
    }

    const id = btn.getAttribute('data-id');
    const email = btn.getAttribute('data-email');

    if (!id) {
      console.error('账号ID不存在');
      showCustomAlert('无法删除：账号ID不存在', 'error');
      return;
    }

    // 二次确认（使用自定义弹窗）
    const confirmed = await showCustomConfirm({
      title: '删除账号',
      message: `确定要删除账号 ${email || '未知'} 吗？`,
      subMessage: '此操作无法撤销！',
      confirmText: '删除',
      type: 'danger'
    });

    if (!confirmed) {
      return;
    }

    try {
      const result = await window.ipcRenderer.invoke('delete-account', id);

      if (result.success) {
        // 刷新列表
        await this.loadAccounts();
        // 自动同步到插件
        this.autoSyncToPlugin();

        // 显示成功提示
        if (typeof showToast === 'function') {
          showToast('删除成功！', 'success');
        } else {
          showCustomAlert('删除成功！', 'success');
        }
      } else {
        throw new Error(result.error || '删除失败');
      }
    } catch (error) {
      console.error('删除账号失败:', error);
      showCustomAlert('删除失败：' + error.message, 'error');
    }
  },

  /**
   * 删除全部账号
   */
  async deleteAllAccounts() {
    try {
      // 获取选中的账号
      const selectedAccounts = await this.getSelectedAccounts();

      // 如果没有选中账号，提示用户
      if (selectedAccounts.length === 0) {
        showCustomAlert('请先选择要删除的账号（勾选复选框）', 'warning');
        return;
      }

      const accountCount = selectedAccounts.length;

      // 第一次确认
      const firstConfirm = await showCustomConfirm({
        title: '删除选中账号',
        message: `警告：此操作将删除选中的 ${accountCount} 个账号！`,
        subMessage: '删除后无法恢复，确定要继续吗？',
        confirmText: '继续',
        type: 'danger'
      });
      if (!firstConfirm) return;

      // 第二次确认（最后确认）
      const finalConfirm = await showCustomConfirm({
        title: '最后确认',
        message: `真的要删除选中的 ${accountCount} 个账号吗？`,
        subMessage: '请再次确认！此操作不可撤销！',
        confirmText: '确定删除',
        type: 'danger'
      });
      if (!finalConfirm) return;

      // 逐个删除选中的账号
      let successCount = 0;
      let failCount = 0;

      for (const account of selectedAccounts) {
        try {
          const deleteResult = await window.ipcRenderer.invoke('delete-account', account.id);
          if (deleteResult.success) {
            successCount++;
          } else {
            failCount++;
            console.error(`删除账号 ${account.email} 失败:`, deleteResult.error);
          }
        } catch (error) {
          failCount++;
          console.error(`删除账号 ${account.email} 失败:`, error);
        }
      }

      // 刷新列表
      await this.loadAccounts();
      // 自动同步到插件
      this.autoSyncToPlugin();

      // 显示结果提示
      if (failCount === 0) {
        if (typeof showToast === 'function') {
          showToast(`成功删除了 ${successCount} 个账号`, 'success');
        } else {
          showCustomAlert(`成功删除了 ${successCount} 个账号`, 'success');
        }
      } else {
        showCustomAlert(`删除了 ${successCount} 个账号，${failCount} 个失败`, 'warning');
      }
    } catch (error) {
      console.error('删除选中账号失败:', error);
      showCustomAlert('删除失败：' + error.message, 'error');
    }
  },

  /**
   * 导出前补齐 API 密钥（双路兜底）
   * 对 apiKey 为空的账号调用 ApiKeyFiller 自动补齐，成功则持久化到 accounts.json 并更新内存对象。
   * @param {Array} accounts 账号列表（会原地修改补齐成功的账号对象）
   * @returns {Promise<{filled: number, failed: number, failedEmails: string[]}>}
   */
  async ensureApiKeys(accounts) {
    if (!Array.isArray(accounts) || accounts.length === 0) {
      return { filled: 0, failed: 0, failedEmails: [] };
    }
    const needsFill = accounts.filter(a => a && !a.apiKey);
    if (needsFill.length === 0) return { filled: 0, failed: 0, failedEmails: [] };

    const ApiKeyFiller = (typeof window !== 'undefined' && window.ApiKeyFiller)
      ? window.ApiKeyFiller
      : require('./apiKeyFiller');

    if (typeof showToast === 'function') {
      showToast(`正在补齐 ${needsFill.length} 个账号的 API 密钥...`, 'info');
    }

    let filled = 0;
    const failedEmails = [];

    for (const acc of needsFill) {
      try {
        const r = await ApiKeyFiller.fillApiKey(acc, null);
        if (r && r.success && r.apiKey) {
          // 原地修改账号对象
          acc.apiKey = r.apiKey;
          acc.name = r.name || acc.name;
          acc.apiServerUrl = r.apiServerUrl || acc.apiServerUrl;
          acc.idToken = r.idToken || acc.idToken;
          acc.refreshToken = r.refreshToken || acc.refreshToken;
          acc.idTokenExpiresAt = r.idTokenExpiresAt || acc.idTokenExpiresAt;
          acc.authMethod = r.authMethod || acc.authMethod;

          // 持久化到 accounts.json（通过主进程 IPC）
          if (acc.id && window.ipcRenderer) {
            try {
              await window.ipcRenderer.invoke('update-account', {
                id: acc.id,
                apiKey: acc.apiKey,
                name: acc.name,
                apiServerUrl: acc.apiServerUrl,
                idToken: acc.idToken,
                refreshToken: acc.refreshToken,
                idTokenExpiresAt: acc.idTokenExpiresAt,
                authMethod: acc.authMethod
              });
            } catch (persistErr) {
              console.warn('[ensureApiKeys] 持久化失败:', acc.email, persistErr.message);
            }
          }
          filled++;
        } else {
          console.warn('[ensureApiKeys] 补齐失败:', acc.email, r && r.reason, r && r.errors);
          failedEmails.push(acc.email || '(未知)');
        }
      } catch (e) {
        console.error('[ensureApiKeys] 异常:', acc.email, e);
        failedEmails.push(acc.email || '(未知)');
      }
    }

    const failed = failedEmails.length;
    if (typeof showToast === 'function') {
      if (failed === 0) {
        showToast(`✅ 成功补齐 ${filled} 个账号的 API 密钥`, 'success');
      } else if (filled === 0) {
        showToast(`❌ API 密钥补齐失败：${failed} 个`, 'error');
      } else {
        showToast(`API 密钥补齐完成：成功 ${filled} / 失败 ${failed}`, 'warning');
      }
    }
    return { filled, failed, failedEmails };
  },

  /**
   * 格式化账号列表为纯文本（提取公共方法，避免重复代码）
   */
  formatAccountsText(accounts) {
    let textContent = '';
    accounts.forEach((acc, index) => {
      textContent += `账号 ${index + 1}:\n`;
      textContent += `邮箱: ${acc.email || ''}\n`;
      textContent += `姓名: ${acc.name || acc.firstName || ''}\n`;
      textContent += `密码: ${acc.password || ''}\n`;
      textContent += `API密钥: ${acc.apiKey || ''}\n`;
      if (index < accounts.length - 1) {
        textContent += '\n';
      }
    });
    return textContent;
  },

  /**
   * 导出选中的账号（不进行类型筛选）
   */
  async exportSelectedAccounts() {
    try {
      // 获取选中的账号
      const selectedAccounts = await this.getSelectedAccounts();

      // 如果没有选中账号，提示用户
      if (selectedAccounts.length === 0) {
        showCustomAlert('请先选择要导出的账号（勾选复选框）', 'warning');
        return;
      }

      // 导出前补齐 API 密钥（双路兜底）
      await this.ensureApiKeys(selectedAccounts);

      // 构建导出数据（纯文本格式）
      const textContent = this.formatAccountsText(selectedAccounts);

      // 生成文件名（account_时间戳.txt）
      const timestamp = Date.now();
      const defaultFileName = `account_selected_${timestamp}.txt`;

      const saveResult = await window.ipcRenderer.invoke('save-file-dialog', {
        title: '导出选中账号',
        defaultPath: defaultFileName,
        filters: [
          { name: '文本文件', extensions: ['txt'] },
          { name: '所有文件', extensions: ['*'] }
        ],
        content: textContent
      });

      if (saveResult.success) {
        if (typeof showToast === 'function') {
          showToast(`成功导出 ${selectedAccounts.length} 个选中账号`, 'success');
        } else {
          showCustomAlert(`账号已成功导出到:\n${saveResult.filePath}\n\n共导出 ${selectedAccounts.length} 个选中账号`, 'success');
        }
      } else if (saveResult.cancelled) {
        // 用户取消了保存
      } else {
        throw new Error(saveResult.error || '保存失败');
      }
    } catch (error) {
      console.error('导出选中账号失败:', error);
      showCustomAlert('导出失败: ' + error.message, 'error');
    }
  },

  /**
   * 导出选中账号到剪贴板
   * 将选中账号信息复制到系统剪贴板，方便快速分享
   */
  async exportToClipboard() {
    try {
      // 获取选中的账号
      const selectedAccounts = await this.getSelectedAccounts();

      // 如果没有选中账号，提示用户
      if (selectedAccounts.length === 0) {
        showCustomAlert('请先选择要导出的账号（勾选复选框）', 'warning');
        return;
      }

      // 导出前补齐 API 密钥（双路兜底）
      await this.ensureApiKeys(selectedAccounts);

      // 构建导出数据（纯文本格式，与"导出选中"格式一致）
      const textContent = this.formatAccountsText(selectedAccounts);

      // 复制到剪贴板
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textContent);
        if (typeof showToast === 'function') {
          showToast(`已复制 ${selectedAccounts.length} 个账号到剪贴板`, 'success');
        } else {
          showCustomAlert(`已成功复制 ${selectedAccounts.length} 个账号到剪贴板`, 'success');
        }
      } else {
        // 降级方案：使用传统方法
        const textarea = document.createElement('textarea');
        textarea.value = textContent;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        try {
          document.execCommand('copy');
          if (typeof showToast === 'function') {
            showToast(`已复制 ${selectedAccounts.length} 个账号到剪贴板`, 'success');
          } else {
            showCustomAlert(`已成功复制 ${selectedAccounts.length} 个账号到剪贴板`, 'success');
          }
        } finally {
          document.body.removeChild(textarea);
        }
      }
    } catch (error) {
      console.error('导出到剪贴板失败:', error);
      showCustomAlert('复制失败: ' + error.message, 'error');
    }
  },

  /**
   * 导出账号 - 支持分类导出
   * @param {string} type - 导出类型: 'all'(全部), 'pro'(Pro账号), 'free'(Free账号), 'enterprise', 'teams', 'trial'
   */
  async exportAccounts(type = 'all') {
    try {
      // 获取选中的账号
      const selectedAccounts = await this.getSelectedAccounts();

      // 如果没有选中账号，提示用户
      if (selectedAccounts.length === 0) {
        showCustomAlert('请先选择要导出的账号（勾选复选框）', 'warning');
        return;
      }

      let accounts = selectedAccounts;
      let exportTypeName = '选中';

      // 根据类型筛选账号（配置映射表，新增类型只需加一行）
      const filterMap = {
        pro: { name: 'Pro' },
        free: { name: 'Free', filterFn: acc => !acc.type || acc.type.toLowerCase() === 'free' || acc.type === '-' },
        enterprise: { name: 'Enterprise' },
        teams: { name: 'Teams' },
        trial: { name: 'Trial' }
      };

      if (type !== 'all' && filterMap[type]) {
        const config = filterMap[type];
        exportTypeName = config.name;
        // free 类型有特殊过滤逻辑，其余统一按 type 小写匹配
        const filterFn = config.filterFn || (acc => acc.type && acc.type.toLowerCase() === type);
        accounts = accounts.filter(filterFn);
        if (accounts.length === 0) {
          showCustomAlert(`没有${exportTypeName}账号可导出`, 'info');
          return;
        }
      }

      // 导出前补齐 API 密钥（双路兜底）
      await this.ensureApiKeys(accounts);

      // 构建导出数据（纯文本格式）
      const textContent = this.formatAccountsText(accounts);

      // 生成文件名（account_时间戳.txt）
      const timestamp = Date.now();
      const defaultFileName = `account_${timestamp}.txt`;

      const saveResult = await window.ipcRenderer.invoke('save-file-dialog', {
        title: `导出${exportTypeName}账号`,
        defaultPath: defaultFileName,
        filters: [
          { name: '文本文件', extensions: ['txt'] },
          { name: '所有文件', extensions: ['*'] }
        ],
        content: textContent
      });

      if (saveResult.success) {
        if (typeof showToast === 'function') {
          showToast(`成功导出 ${accounts.length} 个${exportTypeName}账号`, 'success');
        } else {
          showCustomAlert(`账号已成功导出到:\n${saveResult.filePath}\n\n共导出 ${accounts.length} 个${exportTypeName}账号`, 'success');
        }
      } else if (saveResult.cancelled) {
        // 用户取消了保存
      } else {
        throw new Error(saveResult.error || '保存失败');
      }
    } catch (error) {
      console.error('导出账号失败:', error);
      showCustomAlert('导出失败: ' + error.message, 'error');
    }
  },

  /**
   * 导出单个账号 - 导出为纯文本格式
   */
  async exportSingleAccount(event) {
    const btn = event.target.closest('button');
    const accountData = btn.getAttribute('data-account');

    try {
      const account = JSON.parse(accountData);

      // 导出前补齐 API 密钥（双路兜底）
      if (!account.apiKey) {
        await this.ensureApiKeys([account]);
      }

      // 构建导出数据（纯文本格式）
      let textContent = '';
      textContent += `账号 1:\n`;
      textContent += `邮箱: ${account.email || ''}\n`;
      textContent += `姓名: ${account.name || account.firstName || ''}\n`;
      textContent += `密码: ${account.password || ''}\n`;
      textContent += `API密钥: ${account.apiKey || ''}`;

      // 生成文件名（account_时间戳.txt）
      const timestamp = Date.now();

      const saveResult = await window.ipcRenderer.invoke('save-file-dialog', {
        title: '导出账号',
        defaultPath: `account_${timestamp}.txt`,
        filters: [
          { name: '文本文件', extensions: ['txt'] },
          { name: '所有文件', extensions: ['*'] }
        ],
        content: textContent
      });

      if (saveResult.success) {
        if (typeof showToast === 'function') {
          showToast('账号已导出', 'success');
        } else {
          showCustomAlert(`账号已成功导出到:\n${saveResult.filePath}`, 'success');
        }
      } else if (saveResult.cancelled) {
        // 用户取消了保存
      } else {
        throw new Error(saveResult.error || '保存失败');
      }
    } catch (error) {
      console.error('导出账号失败:', error);
      showCustomAlert('导出失败: ' + error.message, 'error');
    }
  },

  /**
   * 切换账号 - 直接实现，带实时日志弹窗
   */
  async switchAccount(event) {
    const btn = event.target.closest('button');
    const accountId = btn.getAttribute('data-id');

    // 在 try 外声明，确保 finally 中能安全访问并清理（避免 TDZ）
    let logListener = null;
    let pathNotFoundListener = null;
    try {
      // 获取所有账号
      const accountsResult = await window.ipcRenderer.invoke('get-accounts');
      if (!accountsResult.success || !accountsResult.accounts) {
        showCustomAlert('获取账号列表失败', 'error');
        return;
      }

      const account = accountsResult.accounts.find(acc => acc.id === accountId);
      if (!account) {
        showCustomAlert('账号不存在', 'error');
        return;
      }

      // 显示切换确认
      const confirmed = await showCustomConfirm({
        title: '切换账号',
        message: `确定要切换到账号：${account.email} 吗？`,
        subMessage: '这将关闭当前的 Windsurf 应用并重新启动',
        confirmText: '切换',
        type: 'info'
      });
      if (!confirmed) return;

      // 创建日志显示模态框
      const modal = document.createElement('div');
      modal.className = 'modal-overlay active';
      modal.style.zIndex = '10000';
      modal.innerHTML = `
        <div class="modal-dialog modern-modal" style="max-width: 550px;" onclick="event.stopPropagation()">
          <div class="modern-modal-header">
            <div class="modal-title-row">
              <i data-lucide="refresh-cw" style="width: 24px; height: 24px; color: #007aff;"></i>
              <h3 class="modal-title">切换账号</h3>
            </div>
            <button class="modal-close-btn" id="closeSwitchModal" title="关闭">
              <i data-lucide="x" style="width: 20px; height: 20px;"></i>
            </button>
          </div>
          
          <div class="modern-modal-body">
            <div style="background: #f5f5f7; padding: 12px; border-radius: 8px; margin-bottom: 16px;">
              <div style="font-size: 13px; color: #86868b; margin-bottom: 4px;">目标账号</div>
              <div style="font-size: 15px; font-weight: 600; color: #1d1d1f;">${escapeHtml(account.email)}</div>
            </div>
            
            <div style="background: #1d1d1f; border-radius: 8px; padding: 12px; height: 240px; overflow-y: auto; font-family: 'Monaco', 'Menlo', monospace; font-size: 11px; line-height: 1.5;" id="switchLogContainer">
              <div style="color: #34c759;">准备切换账号...</div>
            </div>
          </div>
          
          <div class="modern-modal-footer" id="switchFooter">
            <div style="flex: 1; text-align: left; color: #86868b; font-size: 13px;" id="switchStatus">
              正在处理...
            </div>
          </div>
        </div>
      `;

      document.body.appendChild(modal);

      // 初始化图标（仅扫描弹窗容器）
      if (typeof lucide !== 'undefined') {
        lucide.createIcons({ nodes: Array.from(modal.querySelectorAll('[data-lucide]')) });
      }

      const logContainer = document.getElementById('switchLogContainer');
      const statusEl = document.getElementById('switchStatus');
      const closeBtn = document.getElementById('closeSwitchModal');

      // 切号状态标记
      let isSwitching = true;
      let switchAborted = false;

      // 关闭按钮处理
      closeBtn.onclick = async () => {
        if (isSwitching && !switchAborted) {
          const confirmAbort = await showCustomConfirm({
            title: '中断切号',
            message: '切号正在进行中，强制关闭可能导致数据不完整',
            subMessage: '确定要强制关闭吗？',
            confirmText: '强制关闭',
            type: 'warning'
          });

          if (!confirmAbort) {
            return;
          }

          switchAborted = true;
          addLog('用户中断切号操作');
          statusEl.textContent = '已中断';
          statusEl.style.color = '#ff9500';
        }

        // 清理资源
        if (logListener) {
          window.ipcRenderer.removeListener('switch-log', logListener);
        }
        modal.remove();
      };

      // 添加日志函数
      function addLog(message) {
        let color = '#ffffff';
        if (message.includes('') || message.includes('成功')) {
          color = '#34c759';
        } else if (message.includes('') || message.includes('失败') || message.includes('错误')) {
          color = '#ff3b30';
        } else if (message.includes('') || message.includes('警告')) {
          color = '#ff9500';
        } else if (message.includes('==========')) {
          color = '#007aff';
        }

        const log = document.createElement('div');
        log.style.color = color;
        log.textContent = message;
        logContainer.appendChild(log);
        logContainer.scrollTop = logContainer.scrollHeight;

        // 更新状态
        if (message.includes('切换完成')) {
          isSwitching = false;
          statusEl.textContent = '切换成功';
          statusEl.style.color = '#34c759';
        } else if (message.includes('切换失败')) {
          isSwitching = false;
          statusEl.textContent = '切换失败';
          statusEl.style.color = '#ff3b30';
        }
      }

      // 监听实时日志
      logListener = (event, log) => {
        addLog(log);
      };
      window.ipcRenderer.on('switch-log', logListener);

      // 监听路径未找到消息，自动弹出路径选择对话框
      pathNotFoundListener = async (event, data) => {
        addLog('⚠️ 未找到 Windsurf 安装路径');
        addLog('正在打开路径选择对话框...');

        // 自动弹出路径选择对话框
        await this.showWindsurfPathModal();

        // 提示用户选择路径后重新尝试
        addLog('请选择 Windsurf.exe 文件路径，然后点击保存');
        addLog('保存后请重新点击"切换账号"按钮');
      };
      window.ipcRenderer.on('windsurf-path-not-found', pathNotFoundListener);

      // 执行切换
      addLog('开始执行账号切换...');
      const result = await window.ipcRenderer.invoke('switch-account', account);

      if (result.success) {
        addLog('账号切换完成');
        // 同步当前账号 email 到插件共享配置
        try {
          await window.ipcRenderer.invoke('set-current-account-email', account.email);
          addLog('已同步当前账号到插件');
        } catch (syncErr) {
          console.warn('[切换] 同步当前账号到插件失败:', syncErr.message);
        }
        // 切换成功，延迟刷新页面
        setTimeout(() => {
          window.location.reload();
        }, 2000);
      } else {
        addLog(`切换失败: ${result.error}`);
        statusEl.textContent = '切换失败';
        statusEl.style.color = '#ff3b30';

        // 如果是路径未找到，自动弹出路径选择对话框
        if (result.needsPathSelection) {
          addLog('⚠️ 未找到 Windsurf 安装路径，正在打开路径选择对话框...');
          setTimeout(async () => {
            await this.showWindsurfPathModal();
          }, 500);
        }
      }

      // 点击背景关闭
      modal.onclick = (e) => {
        if (e.target === modal && !isSwitching) {
          modal.remove();
        }
      };

    } catch (error) {
      console.error('切换账号失败:', error);
      showCustomAlert(`切换失败: ${error.message}`, 'error');
    } finally {
      // 无论成功还是失败，都必须清理 IPC 监听器，防止内存泄漏
      if (logListener) {
        window.ipcRenderer.removeListener('switch-log', logListener);
      }
      if (pathNotFoundListener) {
        window.ipcRenderer.removeListener('windsurf-path-not-found', pathNotFoundListener);
      }
    }
  },

  /**
   * 查看账号详情 - 使用模态框展示
   */
  viewAccountDetails(event) {
    const btn = event.target.closest('button');
    const accountData = btn.getAttribute('data-account');

    try {
      const account = JSON.parse(accountData);

      // 有配额元数据时，null 视为 0（已耗尽），避免详情中显示 "-"
      const _dbs = account.billingStrategy;
      const _dqm = !!account.dailyQuotaResetAtUnix || !!account.weeklyQuotaResetAtUnix
          || _dbs === 'quota' || _dbs === 'BILLING_STRATEGY_QUOTA' || _dbs === 2;
      if (_dqm) {
        if (account.dailyQuotaRemainingPercent === undefined || account.dailyQuotaRemainingPercent === null) account.dailyQuotaRemainingPercent = 0;
        if (account.weeklyQuotaRemainingPercent === undefined || account.weeklyQuotaRemainingPercent === null) account.weeklyQuotaRemainingPercent = 0;
      }

      // 创建模态框
      const modal = document.createElement('div');
      modal.className = 'modal-overlay active';
      modal.style.zIndex = '10000';
      // SVG 图标常量（替代 emoji）
      const svgCheck = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#34c759" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:2px;"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';
      const svgXMark = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ff3b30" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:2px;"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>';
      const svgWarn = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ff9500" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:2px;"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
      const svgChart = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#007aff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:4px;"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>';
      const svgZap = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ff9500" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:4px;"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
      const svgUsers = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6e6e73" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:4px;"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
      const svgBot = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#007aff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:4px;"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/></svg>';

      const expiry = this.calculateExpiry(account.createdAt, account.expiresAt);

      // 格式化到期时间显示（只有有 expiresAt 时才显示）
      let expiryDisplay = '-';
      if (account.expiresAt && expiry.expiryDate) {
        const dateStr = expiry.expiryDate.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
        if (expiry.isExpired) {
          expiryDisplay = `${dateStr} (已过期)`;
        } else {
          expiryDisplay = `${dateStr} (剩余${expiry.daysLeft}天)`;
        }
      }

      modal.innerHTML = `
        <div class="modal-dialog modern-modal" style="max-width: 560px;" onclick="event.stopPropagation()">
          <div class="modern-modal-header" style="padding: 14px 16px;">
            <div class="modal-title-row">
              <i data-lucide="user" style="width: 16px; height: 16px; color: #007aff;"></i>
              <h3 style="margin: 0; font-size: 14px; font-weight: 600;">账号详情</h3>
            </div>
            <button class="modal-close-btn" onclick="this.closest('.modal-overlay').remove()" style="width: 24px; height: 24px;">
              <i data-lucide="x" style="width: 14px; height: 14px;"></i>
            </button>
          </div>
          
          <div class="modern-modal-body" style="padding: 16px; max-height: 70vh; overflow-y: auto;">
            <!-- 基本信息 -->
            <div style="display: grid; gap: 6px; font-size: 12px; margin-bottom: 12px;">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="color: #86868b;">邮箱</span>
                <span style="display:flex;align-items:center;gap:4px;">
                  <span style="font-weight: 500; max-width: 300px; overflow: hidden; text-overflow: ellipsis;">${escapeHtml(account.email || '-')}</span>
                  <button onclick="AccountManager.copyToClipboard('${escapeHtml(account.email)}', this)" style="border:none;background:none;cursor:pointer;padding:2px;color:#007aff;font-size:10px;" title="复制邮箱"><i data-lucide="copy" style="width: 12px; height: 12px;"></i></button>
                </span>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="color: #86868b;">密码</span>
                <span style="display:flex;align-items:center;gap:4px;">
                  <span class="detail-pwd-display" style="font-weight: 500;" data-real-pwd="${escapeHtml(account.password || '')}">••••••</span>
                  <button onclick="AccountManager.togglePasswordVisibility(this)" style="border:none;background:none;cursor:pointer;padding:2px;color:#86868b;font-size:10px;" title="显示/隐藏密码"><i data-lucide="eye" style="width: 12px; height: 12px;"></i></button>
                  <button onclick="AccountManager.copyToClipboard(this.parentElement.querySelector('.detail-pwd-display').getAttribute('data-real-pwd'), this)" style="border:none;background:none;cursor:pointer;padding:2px;color:#007aff;font-size:10px;" title="复制密码"><i data-lucide="copy" style="width: 12px; height: 12px;"></i></button>
                </span>
              </div>
              <div style="display: flex; justify-content: space-between;">
                <span style="color: #86868b;">类型</span>
                <span style="font-weight: 500; color: #007aff;">${escapeHtml(account.type || '-')}</span>
              </div>
              <div style="display: flex; justify-content: space-between;">
                <span style="color: #86868b;">到期</span>
                <span style="font-weight: 500; color: ${expiry.expiryColor};">${expiryDisplay}</span>
              </div>
            </div>
            
            <!-- 📊 配额信息 -->
            <div style="border-top: 1px solid rgba(0,0,0,0.06); padding-top: 10px; margin-bottom: 12px;">
              <div style="font-size: 12px; font-weight: 600; margin-bottom: 8px; color: #1d1d1f;">${svgChart}配额信息</div>
              <div style="display: grid; gap: 5px; font-size: 11px;">
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">计费策略</span>
                  <span style="font-weight: 500;">${(account.billingStrategy || '-').replace('BILLING_STRATEGY_', '')}</span>
                </div>
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">日配额剩余</span>
                  <span style="font-weight: 600; color: ${(() => { const rd = account.dailyQuotaRemainingPercent; const rw = account.weeklyQuotaRemainingPercent; const hd = rd !== undefined && rd !== null; const hw = rw !== undefined && rw !== null; const ed = (hd && hw && rw <= 0) ? 0 : rd; return this.getQuotaColor(ed); })()};">${(() => { const rd = account.dailyQuotaRemainingPercent; const rw = account.weeklyQuotaRemainingPercent; const hd = rd !== undefined && rd !== null; const hw = rw !== undefined && rw !== null; const ed = (hd && hw && rw <= 0) ? 0 : rd; return hd ? ed + '%' : '-'; })()}</span>
                </div>
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">周配额剩余</span>
                  <span style="font-weight: 600; color: ${(() => { const rw = account.weeklyQuotaRemainingPercent; return this.getQuotaColor(rw); })()};">${(() => { const rw = account.weeklyQuotaRemainingPercent; const hw = rw !== undefined && rw !== null; return hw ? rw + '%' : '-'; })()}</span>
                </div>
                <div style="margin-top:6px; display:grid; grid-template-columns:1fr 1fr; gap:6px;">
                  <div style="background:rgba(0,122,255,0.06); border:1px solid rgba(0,122,255,0.12); border-radius:6px; padding:6px 8px;">
                    <div style="font-size:10px; color:#86868b; margin-bottom:2px;">日配额刷新</div>
                    <div style="font-size:12px; font-weight:600; color:#007aff;">${this.formatUnixTimestamp(account.dailyQuotaResetAtUnix)}</div>
                    <div style="font-size:10px; color:#86868b; margin-top:1px;">⏱ ${this.formatQuotaResetTime(account.dailyQuotaResetAtUnix)}</div>
                  </div>
                  <div style="background:rgba(88,86,214,0.06); border:1px solid rgba(88,86,214,0.12); border-radius:6px; padding:6px 8px;">
                    <div style="font-size:10px; color:#86868b; margin-bottom:2px;">周配额刷新</div>
                    <div style="font-size:12px; font-weight:600; color:#5856d6;">${this.formatUnixTimestamp(account.weeklyQuotaResetAtUnix)}</div>
                    <div style="font-size:10px; color:#86868b; margin-top:1px;">⏱ ${this.formatQuotaResetTime(account.weeklyQuotaResetAtUnix)}</div>
                  </div>
                </div>
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">Prompt配额上限</span>
                  <span style="font-weight: 500;">${account.availablePromptCredits || '-'}</span>
                </div>
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">Flow配额上限</span>
                  <span style="font-weight: 500;">${account.availableFlowCredits || '-'}</span>
                </div>
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">月度Prompt限额</span>
                  <span style="font-weight: 500;">${account.monthlyPromptCredits || '-'}</span>
                </div>
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">月度Flow限额</span>
                  <span style="font-weight: 500;">${account.monthlyFlowCredits || '-'}</span>
                </div>
                ${(() => { const _om = account.overageBalanceMicros; const _ou = (typeof _om === 'number' && isFinite(_om)) ? _om / 1000000 : 0; const _color = _ou > 0 ? '#16a085' : _ou < 0 ? '#e74c3c' : '#86868b'; const _sign = _ou < 0 ? '-$' : '$'; return `<div style="display: flex; justify-content: space-between;"><span style="color: ${_color}; font-weight: 500;">额外余额</span><span style="font-weight: 600; color: ${_color};">${_sign}${Math.abs(_ou).toFixed(2)}</span></div>`; })()}
                ${account.planStart ? `<div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">套餐开始</span>
                  <span style="font-weight: 500;">${new Date(account.planStart).toLocaleDateString('zh-CN')}</span>
                </div>` : ''}
              </div>
            </div>

            <!-- ⚡ 套餐能力 -->
            ${account.planInfo ? `
            <div style="border-top: 1px solid rgba(0,0,0,0.06); padding-top: 10px; margin-bottom: 12px;">
              <div style="font-size: 12px; font-weight: 600; margin-bottom: 8px; color: #1d1d1f;">${svgZap}套餐能力</div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 4px; font-size: 11px;">
                <span>${account.planInfo.browserEnabled ? svgCheck : svgXMark} 浏览器</span>
                <span>${account.planInfo.cascadeWebSearchEnabled ? svgCheck : svgXMark} 网页搜索</span>
                <span>${account.planInfo.cascadeCanAutoRunCommands ? svgCheck : svgXMark} 自动命令</span>
                <span>${account.planInfo.canAllowCascadeInBackground ? svgCheck : svgXMark} 后台运行</span>
                <span>${account.planInfo.hasAutocompleteFastMode ? svgCheck : svgXMark} 快速补全</span>
                <span>${account.planInfo.hasTabToJump ? svgCheck : svgXMark} Tab跳转</span>
              </div>
              <div style="display: grid; gap: 4px; font-size: 11px; margin-top: 6px;">
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">最大输入Token</span>
                  <span>${account.planInfo.maxNumChatInputTokens || '-'}</span>
                </div>
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">固定上下文</span>
                  <span>${account.planInfo.maxNumPinnedContextItems || '-'} 个</span>
                </div>
                <div style="display: flex; justify-content: space-between;">
                  <span style="color: #86868b;">本地索引上限</span>
                  <span>${account.planInfo.maxLocalIndexSize || '-'}</span>
                </div>
              </div>
            </div>

            ${account.planInfo.defaultTeamConfig ? `
            <div style="border-top: 1px solid rgba(0,0,0,0.06); padding-top: 10px; margin-bottom: 12px;">
              <div style="font-size: 12px; font-weight: 600; margin-bottom: 8px; color: #1d1d1f;">${svgUsers}团队配置</div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 4px; font-size: 11px;">
                <span>${account.planInfo.defaultTeamConfig.allowMcpServers ? svgCheck : svgXMark} MCP服务器</span>
                <span>${account.planInfo.defaultTeamConfig.allowAutoRunCommands ? svgCheck : svgXMark} 自动命令</span>
                <span>${account.planInfo.defaultTeamConfig.allowAppDeployments ? svgCheck : svgXMark} 应用部署</span>
                <span>${account.planInfo.defaultTeamConfig.allowSandboxAppDeployments ? svgCheck : svgXMark} 沙盒部署</span>
                <span>${account.planInfo.defaultTeamConfig.allowArenaMode ? svgCheck : svgXMark} 竞技场</span>
                <span>${account.planInfo.defaultTeamConfig.disableLifeguard ? svgWarn : svgCheck} 安全检查</span>
              </div>
              <div style="display: flex; justify-content: space-between; font-size: 11px; margin-top: 4px;">
                <span style="color: #86868b;">每日新建站点</span>
                <span>${account.planInfo.defaultTeamConfig.maxNewSitesPerDay || '-'} 个</span>
              </div>
            </div>
            ` : ''}

            ${account.planInfo.cascadeAllowedModelsConfig && account.planInfo.cascadeAllowedModelsConfig.length > 0 ? `
            <div style="border-top: 1px solid rgba(0,0,0,0.06); padding-top: 10px; margin-bottom: 12px;">
              <div style="font-size: 12px; font-weight: 600; margin-bottom: 8px; color: #1d1d1f;">${svgBot}支持模型 (${account.planInfo.cascadeAllowedModelsConfig.filter(m => m.modelOrAlias).length}个)</div>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 4px;">
                ${account.planInfo.cascadeAllowedModelsConfig
              .filter(m => m.modelOrAlias)
              .map(m => {
                const name = (m.modelOrAlias.model || m.modelOrAlias.alias || '').replace('MODEL_', '').replace(/_/g, ' ');
                const mult = m.creditMultiplier;
                const isBYOK = name.includes('BYOK');
                const badgeColor = isBYOK ? '#007aff' : mult <= 0.5 ? '#34c759' : mult >= 2 ? '#ff3b30' : mult >= 1.25 ? '#ff9500' : '#86868b';
                const tag = isBYOK ? 'Key' : mult !== undefined ? mult + 'x' : '-';
                return '<div style="display:flex;align-items:center;justify-content:space-between;padding:3px 6px;background:rgba(255,255,255,0.6);border:1px solid rgba(0,0,0,0.06);border-radius:5px;font-size:10px;"><span style="color:#1d1d1f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + name + '</span><span style="margin-left:4px;padding:1px 5px;border-radius:3px;font-size:9px;font-weight:600;color:#fff;background:' + badgeColor + ';flex-shrink:0;">' + tag + '</span></div>';
              }).join('')}
              </div>
            </div>
            ` : ''}
            ` : ''}
            
            ${account.apiKey ? `
            <!-- API Key -->
            <div style="border-top: 1px solid rgba(0,0,0,0.06); padding-top: 10px; margin-bottom: 10px;">
              <div style="font-size: 11px; color: #86868b; margin-bottom: 4px;">
                <span>API Key</span>
              </div>
              <div style="background: #18181b; padding: 8px; border-radius: 4px; font-family: monospace; font-size: 9px; color: #a1a1aa; word-break: break-all; max-height: 40px; overflow-y: auto;">
                ${escapeHtml(account.apiKey)}
              </div>
            </div>
            ` : ''}
            
            ${account.refreshToken ? `
            <!-- Refresh Token -->
            <div style="margin-bottom: 10px;">
              <div style="font-size: 11px; color: #86868b; margin-bottom: 4px;">
                <span>Refresh Token</span>
              </div>
              <div style="background: #18181b; padding: 8px; border-radius: 4px; font-family: monospace; font-size: 9px; color: #a1a1aa; word-break: break-all; max-height: 40px; overflow-y: auto;">
                ${escapeHtml(account.refreshToken)}
              </div>
            </div>
            ` : ''}
          </div>
          
          <div class="modern-modal-footer" style="padding: 12px 16px;">
            <button class="btn btn-secondary" onclick="this.closest('.modal-overlay').remove()" style="font-size: 12px; padding: 6px 16px;">
              关闭
            </button>
          </div>
        </div>
      `;

      // 点击背景关闭
      modal.onclick = (e) => {
        if (e.target === modal) {
          modal.remove();
        }
      };

      document.body.appendChild(modal);

      // 初始化图标（仅扫描弹窗容器）
      if (typeof lucide !== 'undefined') {
        lucide.createIcons({ nodes: Array.from(modal.querySelectorAll('[data-lucide]')) });
      }

      // ===== 异步拉取最新数据并更新弹窗（已刷新过的不再重复拉取） =====
      if (!this._skipAutoRefresh) {
        this._refreshDetailModal(account, modal);
      }

    } catch (error) {
      console.error('查看账号详情失败:', error);
      showCustomAlert('查看详情失败: ' + error.message, 'error');
    }
  },

  /**
   * 通用复制到剪贴板（带按钮反馈）
   * @param {string} text - 要复制的文本
   * @param {HTMLElement} btn - 触发复制的按钮元素
   */
  copyToClipboard(text, btn) {
    navigator.clipboard.writeText(text).then(() => {
      const originalHTML = btn.innerHTML;
      btn.textContent = '已复制';
      setTimeout(() => { btn.innerHTML = originalHTML; }, 1000);
    });
  },

  /**
   * 切换密码显示/隐藏
   * @param {HTMLElement} btn - 触发切换的按钮元素
   */
  togglePasswordVisibility(btn) {
    const pwdEl = btn.parentElement.querySelector('.detail-pwd-display');
    const realPwd = pwdEl.getAttribute('data-real-pwd');
    const isHidden = pwdEl.textContent === '••••••';
    pwdEl.textContent = isHidden ? realPwd : '••••••';
    // 切换图标：显示态用 eye-off，隐藏态用 eye
    const iconName = isHidden ? 'eye-off' : 'eye';
    btn.innerHTML = `<i data-lucide="${iconName}" style="width: 12px; height: 12px;"></i>`;
    if (typeof lucide !== 'undefined') {
      lucide.createIcons({ nodes: Array.from(btn.querySelectorAll('[data-lucide]')) });
    }
  },

  /**
   * 异步刷新详情弹窗的数据
   * 先展示旧数据，API 返回后实时更新弹窗内容
   */
  async _refreshDetailModal(account, modal) {
    try {
      // 检查是否能查询（需要 refreshToken 或 邮箱+密码）
      if (!account.refreshToken && (!account.email || !account.password)) {
        console.log('[详情刷新] 无法刷新：缺少 refreshToken 和邮箱密码');
        return;
      }
      if (typeof window.AccountQuery === 'undefined') {
        console.log('[详情刷新] AccountQuery 模块未加载');
        return;
      }

      // 在弹窗 footer 显示加载状态
      const footer = modal.querySelector('.modern-modal-footer');
      if (footer) {
        const loadingTip = document.createElement('span');
        loadingTip.style.cssText = 'font-size:11px;color:#86868b;margin-right:auto;';
        loadingTip.textContent = '正在获取最新数据...';
        loadingTip.className = 'detail-loading-tip';
        footer.insertBefore(loadingTip, footer.firstChild);
      }

      // 异步查询（强制刷新跳过缓存）
      const queryResult = await window.AccountQuery.queryAccount(account, { force: true });

      // 弹窗可能已经被关闭了
      if (!document.body.contains(modal)) {
        console.log('[详情刷新] 弹窗已关闭，跳过更新');
        return;
      }

      if (!queryResult.success) {
        const tip = modal.querySelector('.detail-loading-tip');
        if (tip) { tip.textContent = '获取失败: ' + (queryResult.error || '未知错误'); tip.style.color = '#ff3b30'; }
        return;
      }

      // 合并新数据到 account 对象（用 ?? 保留旧值，避免 null/undefined 覆盖已有配额数据）
      const freshAccount = {
        ...account,
        type: queryResult.planName || account.type,
        dailyQuotaRemainingPercent: queryResult.dailyQuotaRemainingPercent ?? account.dailyQuotaRemainingPercent,
        weeklyQuotaRemainingPercent: queryResult.weeklyQuotaRemainingPercent ?? account.weeklyQuotaRemainingPercent,
        dailyQuotaResetAtUnix: queryResult.dailyQuotaResetAtUnix ?? account.dailyQuotaResetAtUnix,
        weeklyQuotaResetAtUnix: queryResult.weeklyQuotaResetAtUnix ?? account.weeklyQuotaResetAtUnix,
        billingStrategy: queryResult.billingStrategy ?? account.billingStrategy,
        availablePromptCredits: queryResult.availablePromptCredits,
        availableFlowCredits: queryResult.availableFlowCredits,
        monthlyPromptCredits: queryResult.monthlyPromptCredits,
        monthlyFlowCredits: queryResult.monthlyFlowCredits,
        overageBalanceMicros: queryResult.overageBalanceMicros ?? account.overageBalanceMicros,
        planInfo: queryResult.planInfo || account.planInfo,
        planStart: queryResult.planStart || account.planStart,
        expiresAt: queryResult.expiresAt || account.expiresAt
      };

      // 保存到 JSON 文件
      const updateData = {
        id: account.id,
        type: freshAccount.type,
        dailyQuotaRemainingPercent: freshAccount.dailyQuotaRemainingPercent,
        weeklyQuotaRemainingPercent: freshAccount.weeklyQuotaRemainingPercent,
        dailyQuotaResetAtUnix: freshAccount.dailyQuotaResetAtUnix,
        weeklyQuotaResetAtUnix: freshAccount.weeklyQuotaResetAtUnix,
        billingStrategy: freshAccount.billingStrategy,
        availablePromptCredits: freshAccount.availablePromptCredits,
        availableFlowCredits: freshAccount.availableFlowCredits,
        monthlyPromptCredits: freshAccount.monthlyPromptCredits,
        monthlyFlowCredits: freshAccount.monthlyFlowCredits,
        overageBalanceMicros: freshAccount.overageBalanceMicros,
        planInfo: freshAccount.planInfo,
        planStart: freshAccount.planStart,
        expiresAt: freshAccount.expiresAt
      };
      if (queryResult.newTokenData) {
        updateData.idToken = queryResult.newTokenData.idToken;
        updateData.idTokenExpiresAt = queryResult.newTokenData.idTokenExpiresAt;
        updateData.refreshToken = queryResult.newTokenData.refreshToken;
      }
      await window.ipcRenderer.invoke('update-account', updateData);

      // 关闭旧弹窗，重新打开新弹窗（最简单的方式刷新所有内容）
      modal.remove();
      // 用新数据重新打开详情弹窗
      const fakeBtn = document.createElement('button');
      fakeBtn.setAttribute('data-account', JSON.stringify(freshAccount));
      const fakeEvent = { target: fakeBtn, stopPropagation: () => { } };
      // 标记为不需要再次刷新（避免无限循环）
      this._skipAutoRefresh = true;
      this.viewAccountDetails(fakeEvent);
      this._skipAutoRefresh = false;

      // 刷新列表
      await this.loadAccounts();

      console.log(`[详情刷新] 账号 ${account.email} 数据已更新`);
    } catch (error) {
      console.error('[详情刷新] 失败:', error);
      // 更新加载提示为错误
      if (document.body.contains(modal)) {
        const tip = modal.querySelector('.detail-loading-tip');
        if (tip) { tip.textContent = '获取最新数据失败'; tip.style.color = '#ff9500'; }
      }
    }
  },

  /**
   * 刷新账号信息 - 查询积分并更新到 JSON 文件
   */
  async refreshAccountInfo(event) {
    const btn = event.target.closest('button');
    const accountData = btn.getAttribute('data-account');

    try {
      const account = JSON.parse(accountData);

      // 检查 AccountQuery 模块是否已加载
      if (typeof window.AccountQuery === 'undefined') {
        console.error('AccountQuery 模块未加载');
        showCustomAlert('查询模块未加载，请刷新页面重试', 'error');
        return;
      }

      // 如果没有 refreshToken 也没有邮箱密码，才无法刷新
      if (!account.refreshToken && (!account.email || !account.password)) {
        showCustomAlert('该账号缺少 refreshToken 且无邮箱密码，无法刷新', 'warning');
        return;
      }

      if (typeof showToast === 'function') {
        showToast('正在刷新账号信息...', 'info');
      }

      // 使用 accountQuery.js 中的 queryAccount 方法
      // queryAccount 已经内置了自动Token刷新和重新登录逻辑，手动刷新必须加 force: true
      const queryResult = await window.AccountQuery.queryAccount(account, { force: true });

      if (queryResult.success) {
        // 准备更新的账号数据（用 ?? 保留旧值，避免 null 覆盖已有配额）
        const updatedAccount = {
          id: account.id,
          type: queryResult.planName || account.type || '-',
          // 新版配额字段
          dailyQuotaRemainingPercent: queryResult.dailyQuotaRemainingPercent ?? account.dailyQuotaRemainingPercent,
          weeklyQuotaRemainingPercent: queryResult.weeklyQuotaRemainingPercent ?? account.weeklyQuotaRemainingPercent,
          dailyQuotaResetAtUnix: queryResult.dailyQuotaResetAtUnix ?? account.dailyQuotaResetAtUnix,
          weeklyQuotaResetAtUnix: queryResult.weeklyQuotaResetAtUnix ?? account.weeklyQuotaResetAtUnix,
          billingStrategy: queryResult.billingStrategy ?? account.billingStrategy,
          // 配额上限
          availablePromptCredits: queryResult.availablePromptCredits,
          availableFlowCredits: queryResult.availableFlowCredits,
          monthlyPromptCredits: queryResult.monthlyPromptCredits,
          monthlyFlowCredits: queryResult.monthlyFlowCredits,
          // 超额余额（微美元）— API 未返回时保留已有值，避免覆盖破甲/Devin Extra 写入的数据
          overageBalanceMicros: queryResult.overageBalanceMicros ?? account.overageBalanceMicros ?? 0,
          // 兼容旧版
          credits: queryResult.totalCredits || 0,
          usage: 0,
          totalCredits: queryResult.totalCredits || 0,
          usedCredits: 0,
          expiresAt: queryResult.expiresAt || null,
          // 完整套餐信息（详情弹窗用）
          planInfo: queryResult.planInfo || null,
          planStart: queryResult.planStart || null
        };

        // 如果查询结果包含新的 Token 信息,也一起更新
        if (queryResult.newTokenData) {
          updatedAccount.idToken = queryResult.newTokenData.idToken;
          updatedAccount.idTokenExpiresAt = queryResult.newTokenData.idTokenExpiresAt;
          updatedAccount.refreshToken = queryResult.newTokenData.refreshToken;
        }

        // 调用 IPC 更新账号信息到 JSON 文件
        const updateResult = await window.ipcRenderer.invoke('update-account', updatedAccount);

        if (updateResult.success) {
          // 刷新列表显示
          await this.loadAccounts();

          // 构造配额提示
          const dailyQ = queryResult.dailyQuotaRemainingPercent !== undefined ? queryResult.dailyQuotaRemainingPercent + '%' : '-';
          const weeklyQ = queryResult.weeklyQuotaRemainingPercent !== undefined ? queryResult.weeklyQuotaRemainingPercent + '%' : '-';
          if (typeof showToast === 'function') {
            showToast(`刷新成功！类型: ${updatedAccount.type}, 日配额: ${dailyQ}, 周配额: ${weeklyQ}`, 'success');
          } else {
            showCustomAlert(`刷新成功！\n类型: ${updatedAccount.type}\n日配额剩余: ${dailyQ}\n周配额剩余: ${weeklyQ}`, 'success');
          }
        } else {
          throw new Error(updateResult.error || '更新账号信息失败');
        }
      } else {
        console.error('刷新失败，详细信息:', queryResult);
        const errorMsg = queryResult.error || '未知错误';

        // 提供更友好的错误提示
        let userMessage = `刷新失败：${errorMsg}`;
        let detailHints = [];

        if (errorMsg.includes('账号缺少邮箱或密码')) {
          detailHints.push('该账号缺少登录凭据，请手动重新获取Token');
        } else if (errorMsg.includes('401')) {
          detailHints.push('Token验证失败，请检查控制台日志查看详细错误信息');
        } else if (errorMsg.includes('重新获取Token失败')) {
          detailHints.push('邮箱或密码错误，请检查登录凭据是否正确');
        }

        this.showRefreshErrorModal(userMessage, detailHints);
      }
    } catch (error) {
      console.error('刷新账号信息失败:', error);
      console.error('错误堆栈:', error.stack);

      let errorMsg = `刷新失败: ${error.message}`;
      let detailHints = [];
      if (error.message.includes('401') || error.message.includes('Token')) {
        detailHints.push('请打开控制台（F12）查看详细错误日志');
      }

      this.showRefreshErrorModal(errorMsg, detailHints);
    }
  },

  /**
   * 切换密码显示/隐藏
   */
  togglePassword(event) {
    // 阻止事件冒泡
    event.stopPropagation();

    // 获取按钮元素
    const btn = event.target.closest('button.password-toggle');
    if (!btn) {
      console.error('找不到密码切换按钮');
      return;
    }

    // 获取密码列
    const passwordCol = btn.closest('.acc-col-password');
    if (!passwordCol) {
      console.error('找不到密码列元素');
      return;
    }

    const masked = passwordCol.querySelector('.password-masked');
    const text = passwordCol.querySelector('.password-text');
    const icon = btn.querySelector('i');

    if (!masked || !text) {
      console.error('找不到密码显示元素');
      return;
    }

    // 切换显示状态
    if (masked.style.display !== 'none') {
      masked.style.display = 'none';
      text.style.display = 'inline';
      if (icon) icon.setAttribute('data-lucide', 'eye-off');
    } else {
      masked.style.display = 'inline';
      text.style.display = 'none';
      if (icon) icon.setAttribute('data-lucide', 'eye');
    }

    // 重新初始化图标（只初始化当前按钮的图标）
    if (typeof lucide !== 'undefined' && icon) {
      requestAnimationFrame(() => {
        lucide.createIcons({ icons: { eye: lucide.icons.Eye, 'eye-off': lucide.icons.EyeOff }, nameAttr: 'data-lucide' });
      });
    }
  },

  /**
   * 通过邮箱点击打开详情弹窗
   * @param {Event} event - 点击事件
   * @param {string} accountId - 账号ID
   */
  async openDetailByEmail(event, accountId) {
    event.stopPropagation();
    // 从账号行获取数据
    const row = event.target.closest('.account-item');
    if (!row) return;
    // 从当前已加载的账号列表中找到对应账号（旧数据，作为兜底）
    const accountData = this.currentAccounts?.find(acc => acc.id === accountId);
    if (!accountData) return;

    // 判断是否有条件查询最新数据
    const canQuery = (accountData.refreshToken || (accountData.email && accountData.password))
      && typeof window.AccountQuery !== 'undefined';

    if (canQuery) {
      // 显示 loading 提示（非弹窗，只是一个小浮层）
      let loadingOverlay = null;
      try {
        loadingOverlay = document.createElement('div');
        loadingOverlay.className = 'modal-overlay active';
        loadingOverlay.style.zIndex = '10001';
        loadingOverlay.innerHTML = `
          <div style="background:rgba(255,255,255,0.92);backdrop-filter:blur(12px);padding:20px 32px;border-radius:12px;text-align:center;box-shadow:0 8px 32px rgba(0,0,0,0.12);border:1px solid rgba(255,255,255,0.4);">
            <div style="font-size:13px;color:#1d1d1f;font-weight:500;">正在获取最新数据...</div>
            <div style="font-size:11px;color:#86868b;margin-top:4px;">${escapeHtml(accountData.email)}</div>
          </div>
        `;
        document.body.appendChild(loadingOverlay);

        // 异步查询最新数据（手动点击详情强制刷新）
        const queryResult = await window.AccountQuery.queryAccount(accountData, { force: true });

        // 移除 loading
        if (loadingOverlay && document.body.contains(loadingOverlay)) {
          loadingOverlay.remove();
          loadingOverlay = null;
        }

        if (queryResult.success) {
          // 合并新数据（用 ?? 保留旧值，避免 null 覆盖已有配额）
          const freshAccount = {
            ...accountData,
            type: queryResult.planName || accountData.type,
            dailyQuotaRemainingPercent: queryResult.dailyQuotaRemainingPercent ?? accountData.dailyQuotaRemainingPercent,
            weeklyQuotaRemainingPercent: queryResult.weeklyQuotaRemainingPercent ?? accountData.weeklyQuotaRemainingPercent,
            dailyQuotaResetAtUnix: queryResult.dailyQuotaResetAtUnix ?? accountData.dailyQuotaResetAtUnix,
            weeklyQuotaResetAtUnix: queryResult.weeklyQuotaResetAtUnix ?? accountData.weeklyQuotaResetAtUnix,
            billingStrategy: queryResult.billingStrategy ?? accountData.billingStrategy,
            availablePromptCredits: queryResult.availablePromptCredits,
            availableFlowCredits: queryResult.availableFlowCredits,
            monthlyPromptCredits: queryResult.monthlyPromptCredits,
            monthlyFlowCredits: queryResult.monthlyFlowCredits,
            overageBalanceMicros: queryResult.overageBalanceMicros ?? accountData.overageBalanceMicros,
            planInfo: queryResult.planInfo || accountData.planInfo,
            planStart: queryResult.planStart || accountData.planStart,
            expiresAt: queryResult.expiresAt || accountData.expiresAt
          };

          // 保存到 JSON 文件
          const updateData = {
            id: accountData.id,
            type: freshAccount.type,
            dailyQuotaRemainingPercent: freshAccount.dailyQuotaRemainingPercent,
            weeklyQuotaRemainingPercent: freshAccount.weeklyQuotaRemainingPercent,
            dailyQuotaResetAtUnix: freshAccount.dailyQuotaResetAtUnix,
            weeklyQuotaResetAtUnix: freshAccount.weeklyQuotaResetAtUnix,
            billingStrategy: freshAccount.billingStrategy,
            availablePromptCredits: freshAccount.availablePromptCredits,
            availableFlowCredits: freshAccount.availableFlowCredits,
            monthlyPromptCredits: freshAccount.monthlyPromptCredits,
            monthlyFlowCredits: freshAccount.monthlyFlowCredits,
            overageBalanceMicros: freshAccount.overageBalanceMicros,
            planInfo: freshAccount.planInfo,
            planStart: freshAccount.planStart,
            expiresAt: freshAccount.expiresAt
          };
          if (queryResult.newTokenData) {
            updateData.idToken = queryResult.newTokenData.idToken;
            updateData.idTokenExpiresAt = queryResult.newTokenData.idTokenExpiresAt;
            updateData.refreshToken = queryResult.newTokenData.refreshToken;
          }
          // 非阻塞保存和刷新列表
          window.ipcRenderer.invoke('update-account', updateData).catch(e => console.warn('[详情] 保存失败:', e));
          this.loadAccounts().catch(() => { });

          // 用新数据弹出卡片（跳过自动刷新，避免重复查询）
          const fakeBtn = document.createElement('button');
          fakeBtn.setAttribute('data-account', JSON.stringify(freshAccount));
          const fakeEvent = { target: fakeBtn, stopPropagation: () => { } };
          this._skipAutoRefresh = true;
          this.viewAccountDetails(fakeEvent);
          this._skipAutoRefresh = false;

          console.log(`[详情] 使用最新数据打开 ${accountData.email}`);
          return;
        }
      } catch (error) {
        console.warn(`[详情] 获取最新数据失败，降级使用旧数据:`, error.message);
      } finally {
        // 确保 loading 被移除
        if (loadingOverlay && document.body.contains(loadingOverlay)) {
          loadingOverlay.remove();
        }
      }
    }

    // 降级：用旧数据直接弹出卡片（也跳过自动刷新，因为上面已经尝试过了）
    const fakeBtn = document.createElement('button');
    fakeBtn.setAttribute('data-account', JSON.stringify(accountData));
    const fakeEvent = { target: fakeBtn, stopPropagation: () => { } };
    this._skipAutoRefresh = true;
    this.viewAccountDetails(fakeEvent);
    this._skipAutoRefresh = false;
  },

  /**
   * 复制邮箱
   */
  async copyEmailText(event) {
    event.stopPropagation();

    const emailEl = event.target.closest('.acc-col-email');
    if (!emailEl) {
      console.error('找不到邮箱元素');
      return;
    }

    // 先保存原始文本和颜色
    const originalText = emailEl.textContent.trim();
    const originalColor = emailEl.style.color;

    try {
      await this.copyToClipboard(originalText);

      emailEl.textContent = '已复制';
      emailEl.style.color = '#34c759';

      setTimeout(() => {
        emailEl.textContent = originalText;
        emailEl.style.color = originalColor;
      }, 1000);
    } catch (error) {
      console.error('复制邮箱失败:', error);
      showCustomAlert('复制失败: ' + error.message, 'error');
    }
  },

  /**
   * 复制密码
   */
  async copyPasswordText(event) {
    event.stopPropagation();

    const passwordEl = event.target.closest('.password-text');
    if (!passwordEl) {
      console.error('找不到密码文本元素');
      return;
    }

    const password = passwordEl.textContent.trim();

    try {
      await this.copyToClipboard(password);

      const originalText = passwordEl.textContent;
      const originalColor = passwordEl.style.color;

      passwordEl.textContent = '已复制';
      passwordEl.style.color = '#34c759';

      setTimeout(() => {
        passwordEl.textContent = originalText;
        passwordEl.style.color = originalColor;
      }, 1000);
    } catch (error) {
      console.error('复制密码失败:', error);
      showCustomAlert('复制失败: ' + error.message, 'error');
    }
  },

  /**
   * 复制到剪贴板
   */
  async copyToClipboard(text) {
    try {
      const result = await window.ipcRenderer.invoke('copy-to-clipboard', text);
      if (!result.success) {
        throw new Error(result.error || '复制失败');
      }
    } catch (error) {
      console.error('复制失败:', error);
      throw error;
    }
  },

  /**
   * 显示导入账号表单 - 调用 renderer.js 中的实现
   * 注意：导入账号的完整实现在 renderer.js 中
   */
  showImportAccountForm() {
    // 直接调用全局函数（在 renderer.js 中定义）
    // 由于这个方法不会被全局包装器覆盖，所以不会递归
    const globalFunc = window['showImportAccountForm'];
    if (globalFunc && globalFunc !== this.showImportAccountForm) {
      globalFunc();
    } else {
      console.error('导入账号功能未找到');
      showCustomAlert('导入功能未加载，请刷新页面重试', 'error');
    }
  },

  /**
   * 显示分组管理弹窗
   */
  async showGroupManageModal() {
    // 获取分组列表
    let groups = ['默认分组'];
    try {
      const result = await window.ipcRenderer.invoke('get-account-groups');
      if (result.success && Array.isArray(result.groups)) {
        groups = result.groups;
      }
    } catch (e) {
      console.warn('[分组管理] 获取分组列表失败:', e.message);
    }

    // 创建弹窗
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.id = 'groupManageOverlay';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modern-modal';
    dialog.style.maxWidth = '450px';

    // 渲染分组列表函数
    const renderGroupList = (groupList) => {
      return groupList.map(g => `
        <div class="group-item" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border: 1px solid #e5e5ea; border-radius: 8px; margin-bottom: 8px; background: var(--glass-bg, rgba(255, 255, 255, 0.65));">
          <span style="font-size: 14px; color: #1d1d1f;">${g}</span>
          ${g !== '默认分组' ? `
            <button class="btn-delete-group" data-group="${g}" style="padding: 4px 8px; border: none; background: #ff3b30; color: white; border-radius: 4px; font-size: 12px; cursor: pointer;" title="删除分组">
              <i data-lucide="trash-2" style="width: 12px; height: 12px;"></i>
            </button>
          ` : '<span style="font-size: 12px; color: #86868b;">(不可删除)</span>'}
        </div>
      `).join('');
    };

    dialog.innerHTML = `
      <div class="modern-modal-header">
        <div class="modal-title-row">
          <i data-lucide="folder" style="width: 24px; height: 24px; color: #007aff;"></i>
          <h3 class="modal-title">分组管理</h3>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('groupManageOverlay').remove()">
          <i data-lucide="x" style="width: 20px; height: 20px;"></i>
        </button>
      </div>
      <div class="modern-modal-body">
        <div style="margin-bottom: 16px;">
          <label style="display: block; font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">新建分组：</label>
          <div style="display: flex; gap: 8px;">
            <input type="text" id="newGroupNameInput" placeholder="输入新分组名称" style="flex: 1; padding: 10px 12px; border: 1px solid #e5e5ea; border-radius: 8px; font-size: 13px; background: var(--glass-bg, rgba(255, 255, 255, 0.65));">
            <button id="addGroupBtn" class="btn btn-primary" style="padding: 10px 16px;">
              <i data-lucide="plus" style="width: 14px; height: 14px;"></i>
              添加
            </button>
          </div>
        </div>
        
        <div style="margin-bottom: 16px;">
          <label style="display: block; font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">现有分组 (${groups.length})：</label>
          <div id="groupListContainer" style="max-height: 250px; overflow-y: auto;">
            ${renderGroupList(groups)}
          </div>
        </div>
        
        <div class="form-tip" style="background: #fff3cd; border-color: #ffc107; color: #856404;">
          <i data-lucide="info" style="width: 16px; height: 16px; flex-shrink: 0;"></i>
          <span>删除分组时，可选择将账号移至"默认分组"或直接删除账号。</span>
        </div>
      </div>
      <div class="modern-modal-footer">
        <button class="btn btn-secondary" onclick="document.getElementById('groupManageOverlay').remove()">
          <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          关闭
        </button>
      </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 添加分组按钮事件
    document.getElementById('addGroupBtn').onclick = async () => {
      const input = document.getElementById('newGroupNameInput');
      const newName = input.value.trim();
      if (!newName) {
        showCustomAlert('请输入分组名称', 'warning');
        return;
      }

      try {
        const result = await window.ipcRenderer.invoke('add-account-group', newName);
        if (result.success) {
          // 更新分组列表显示
          const container = document.getElementById('groupListContainer');
          container.innerHTML = renderGroupList(result.groups);
          input.value = '';
          // 重新初始化图标和绑定删除事件
          if (typeof lucide !== 'undefined') lucide.createIcons();
          this.bindGroupDeleteEvents();
          if (typeof showToast === 'function') {
            showToast(`分组 "${newName}" 创建成功`, 'success');
          }
        } else {
          showCustomAlert(result.error || '创建失败', 'error');
        }
      } catch (e) {
        showCustomAlert('创建分组失败: ' + e.message, 'error');
      }
    };

    // 回车键添加分组
    document.getElementById('newGroupNameInput').onkeypress = (e) => {
      if (e.key === 'Enter') {
        document.getElementById('addGroupBtn').click();
      }
    };

    // 绑定删除按钮事件
    this.bindGroupDeleteEvents();

    // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
    bindSafeOverlayClose(overlay, () => overlay.remove());
  },

  /**
   * 绑定分组删除按钮事件
   */
  bindGroupDeleteEvents() {
    const deleteButtons = document.querySelectorAll('.btn-delete-group');
    deleteButtons.forEach(btn => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const groupName = btn.getAttribute('data-group');

        // 使用自定义弹窗让用户选择是否删除账号
        const deleteAccountsChoice = await new Promise((resolve) => {
          const overlay = document.createElement('div');
          overlay.className = 'modal-overlay active';
          overlay.id = 'deleteGroupConfirmOverlay';

          const dialog = document.createElement('div');
          dialog.className = 'modal-dialog modern-modal';
          dialog.style.maxWidth = '400px';

          dialog.innerHTML = `
            <div class="modern-modal-header">
              <div class="modal-title-row">
                <i data-lucide="trash-2" style="width: 24px; height: 24px; color: #ff3b30;"></i>
                <h3 class="modal-title">删除分组</h3>
              </div>
            </div>
            <div class="modern-modal-body">
              <p style="font-size: 14px; color: #1d1d1f; margin-bottom: 16px;">
                确定要删除分组 "<strong>${groupName}</strong>" 吗？
              </p>
              <label style="display: flex; align-items: center; cursor: pointer; padding: 12px; background: rgba(255, 59, 48, 0.1); border-radius: 8px; margin-bottom: 12px;">
                <input type="checkbox" id="deleteGroupAccountsCheckbox" style="margin-right: 10px; transform: scale(1.2);">
                <span style="color: #ff3b30; font-size: 13px; font-weight: 500;">同时删除该分组下的所有账号</span>
              </label>
              <p id="deleteGroupHint" style="font-size: 12px; color: #86868b; padding-left: 4px;">
                不勾选时，账号将移至"默认分组"
              </p>
            </div>
            <div class="modern-modal-footer">
              <button class="btn btn-secondary" id="cancelDeleteGroupBtn">取消</button>
              <button class="btn btn-primary" id="confirmDeleteGroupBtn" style="background: #ff3b30;">确认删除</button>
            </div>
          `;

          overlay.appendChild(dialog);
          document.body.appendChild(overlay);

          // 初始化图标
          if (typeof lucide !== 'undefined') lucide.createIcons();

          // 复选框状态变化时更新提示
          const checkbox = document.getElementById('deleteGroupAccountsCheckbox');
          const hint = document.getElementById('deleteGroupHint');
          checkbox.onchange = () => {
            if (checkbox.checked) {
              hint.textContent = '⚠️ 账号将被永久删除，无法恢复！';
              hint.style.color = '#ff3b30';
            } else {
              hint.textContent = '不勾选时，账号将移至"默认分组"';
              hint.style.color = '#86868b';
            }
          };

          // 取消按钮
          document.getElementById('cancelDeleteGroupBtn').onclick = () => {
            overlay.remove();
            resolve(null); // null 表示取消
          };

          // 确认按钮
          document.getElementById('confirmDeleteGroupBtn').onclick = () => {
            const deleteAccounts = checkbox.checked;
            overlay.remove();
            resolve(deleteAccounts); // true=删除账号, false=移动账号
          };

          // 点击遮罩取消（mousedown+click 双重检测，防止拖选文字时误关闭）
          bindSafeOverlayClose(overlay, () => {
            overlay.remove();
            resolve(null);
          });
        });

        // 用户取消操作
        if (deleteAccountsChoice === null) return;

        try {
          // 传递分组名和是否删除账号的选项
          const result = await window.ipcRenderer.invoke('delete-account-group', groupName, deleteAccountsChoice);
          if (result.success) {
            // 更新分组列表显示
            const container = document.getElementById('groupListContainer');
            container.innerHTML = result.groups.map(g => `
              <div class="group-item" style="display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; border: 1px solid #e5e5ea; border-radius: 8px; margin-bottom: 8px; background: var(--glass-bg, rgba(255, 255, 255, 0.65));">
                <span style="font-size: 14px; color: #1d1d1f;">${g}</span>
                ${g !== '默认分组' ? `
                  <button class="btn-delete-group" data-group="${g}" style="padding: 4px 8px; border: none; background: #ff3b30; color: white; border-radius: 4px; font-size: 12px; cursor: pointer;" title="删除分组">
                    <i data-lucide="trash-2" style="width: 12px; height: 12px;"></i>
                  </button>
                ` : '<span style="font-size: 12px; color: #86868b;">(不可删除)</span>'}
              </div>
            `).join('');
            // 重新初始化图标和绑定删除事件
            if (typeof lucide !== 'undefined') lucide.createIcons();
            this.bindGroupDeleteEvents();
            // 刷新账号列表
            this.loadAccounts();
            if (typeof showToast === 'function') {
              showToast(`分组 "${groupName}" 已删除`, 'success');
            }
          } else {
            showCustomAlert(result.error || '删除失败', 'error');
          }
        } catch (e) {
          showCustomAlert('删除分组失败: ' + e.message, 'error');
        }
      };
    });
  },

  /**
   * 显示批量粘贴表单
   */
  async showBatchPasteForm() {
    // 先获取分组列表
    let groups = ['默认分组'];
    try {
      const result = await window.ipcRenderer.invoke('get-account-groups');
      if (result.success && Array.isArray(result.groups)) {
        groups = result.groups;
      }
    } catch (e) {
      console.warn('[批量粘贴] 获取分组列表失败:', e.message);
    }

    // 生成自定义下拉选项 HTML（与全部分组、自动绑卡选择账号下拉框一致）
    const groupOptionsHtml = groups.map((g, index) => `
      <div class="custom-select-option${index === 0 ? ' selected' : ''}" data-value="${g}" 
        onclick="AccountManager.selectBatchPasteGroup('${g}')"
        style="padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;${index === 0 ? ' background: rgba(0, 122, 255, 0.1);' : ''}"
        onmouseover="this.style.background='rgba(0, 122, 255, 0.1)'" 
        onmouseout="this.style.background='${index === 0 ? 'rgba(0, 122, 255, 0.1)' : 'transparent'}'">
        <i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
        ${g}
      </div>
    `).join('');

    // 创建自定义弹窗
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modern-modal';
    // 限制弹窗最大高度，使用 flex 布局让 body 可滚动
    dialog.style.cssText = 'max-width: 600px; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden;';

    dialog.innerHTML = `
      <div class="modern-modal-header" style="flex-shrink: 0;">
        <div class="modal-title-row">
          <i data-lucide="clipboard-paste" style="width: 24px; height: 24px; color: #007aff;"></i>
          <h3 class="modal-title">批量粘贴账号</h3>
        </div>
        <button class="modal-close-btn" onclick="this.closest('.modal-overlay').remove()">
          <i data-lucide="x" style="width: 20px; height: 20px;"></i>
        </button>
      </div>
      <div class="modern-modal-body" style="flex: 1; overflow-y: auto; overflow-x: hidden; min-height: 0;">
        <div style="margin-bottom: 20px;">
          <h4 style="font-size: 14px; font-weight: 600; color: #1d1d1f; margin-bottom: 12px;">格式说明：</h4>
          <p style="font-size: 13px; color: #1d1d1f; margin-bottom: 16px;">一行一个账号密码，账号和密码之间用空格或制表符隔开</p>
        </div>
        
        <div style="background: #f5f5f7; border-radius: 8px; padding: 16px; margin-bottom: 20px;">
          <div style="font-size: 12px; font-weight: 600; color: #6e6e73; margin-bottom: 8px;">格式示例：</div>
          <pre style="background: #ffffff; border: 1px solid #e5e5ea; border-radius: 6px; padding: 12px; margin: 0; font-size: 11px; color: #1d1d1f; overflow-x: auto; font-family: 'Monaco', 'Menlo', monospace;">ufxabosvfv@helpthechildren.uk	SUIRrvJ8G2!@
ihdehzzplx@cementingfutures.org	hX8unKvP0Sp~</pre>
        </div>

        <div style="margin-bottom: 16px; position: relative;">
          <label style="display: block; font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">选择分组：</label>
          <div style="display: flex; gap: 8px; align-items: center;">
            <!-- 自定义下拉菜单 -->
            <div class="custom-select-container" style="position: relative; flex: 1;">
              <div id="batchPasteGroupTrigger" class="custom-select-trigger"
                onclick="AccountManager.toggleBatchPasteGroupDropdown()"
                style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; 
                       border: 1px solid #e5e5ea; border-radius: 8px; cursor: pointer;
                       background: rgba(255, 255, 255, 0.95); font-size: 13px;">
                <span id="batchPasteGroupLabel">
                  <i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
                  ${groups[0]}
                </span>
                <i data-lucide="chevron-down" style="width: 16px; height: 16px; color: #86868b;"></i>
              </div>
              <div id="batchPasteGroupDropdown" class="custom-select-dropdown" 
                style="display: none; position: absolute; top: 100%; left: 0; right: 0; z-index: 1000;
                       background: rgba(255, 255, 255, 0.95); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
                       border: 1px solid #e5e5ea; border-radius: 8px; margin-top: 4px;
                       max-height: 200px; overflow-y: auto; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);">
                ${groupOptionsHtml}
              </div>
              <!-- 隐藏的input用于存储选中值 -->
              <input type="hidden" id="batchPasteGroupSelect" value="${groups[0]}">
            </div>
            <button type="button" id="addNewGroupBtn" style="padding: 10px 16px; border: 1px solid #007aff; border-radius: 8px; background: transparent; color: #007aff; font-size: 13px; cursor: pointer; white-space: nowrap;" title="新建分组">
              <i data-lucide="plus" style="width: 14px; height: 14px;"></i>
            </button>
          </div>
        </div>
        
        <div style="margin-bottom: 16px;">
          <label style="display: block; font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">粘贴账号数据：</label>
          <textarea id="batchPasteTextarea" placeholder="请粘贴账号密码数据，一行一个，格式：邮箱 密码 或 GitHub三段式（username----password----totp）" style="width: 100%; min-height: 200px; padding: 12px; border: 1px solid #e5e5ea; border-radius: 8px; font-size: 13px; font-family: 'Monaco', 'Menlo', monospace; resize: vertical; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); backdrop-filter: blur(8px);"></textarea>
        </div>
        
        <!-- 自动获取选项 -->
        <div style="margin-bottom: 16px;">
          <label style="display: block; font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 12px;">自动获取选项</label>
          <div style="display: flex; flex-direction: row; align-items: center; gap: 16px;">
            <label class="checkbox-wrapper" style="display: flex; align-items: center; cursor: pointer; padding: 4px 0; flex-shrink: 0;">
              <input type="checkbox" id="autoGetTokenBatch" style="margin-right: 6px; transform: scale(1.05);">
              <span style="color: #1d1d1f; font-size: 12px; white-space: nowrap;">自动获取 Token</span>
            </label>
            <label class="checkbox-wrapper" style="display: flex; align-items: center; cursor: pointer; padding: 4px 0; flex-shrink: 0;">
              <input type="checkbox" id="autoGetCreditsBatch" style="margin-right: 6px; transform: scale(1.05);">
              <span style="color: #1d1d1f; font-size: 12px; white-space: nowrap;">自动获取积分</span>
            </label>
          </div>
        </div>

        <div class="form-tip" style="background: #e3f2fd; border-color: #90caf9; color: #1976d2;">
          <i data-lucide="info" style="width: 16px; height: 16px; flex-shrink: 0;"></i>
          <span>支持空格或制表符分隔，每行一个账号。空行将被自动忽略。</span>
        </div>
      </div>
      <div class="modern-modal-footer" style="flex-shrink: 0;">
        <button class="btn btn-secondary" onclick="this.closest('.modal-overlay').remove()">
          <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          取消
        </button>
        <button class="btn btn-primary" id="confirmBatchPasteBtn">
          <i data-lucide="check" style="width: 16px; height: 16px;"></i>
          确定添加
        </button>
      </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 新建分组按钮事件 - 使用自定义输入弹窗（Electron 不支持 prompt）
    document.getElementById('addNewGroupBtn').onclick = async () => {
      // 创建输入弹窗
      const inputOverlay = document.createElement('div');
      inputOverlay.className = 'modal-overlay active';
      inputOverlay.id = 'newGroupInputOverlay';
      inputOverlay.style.zIndex = '10001';

      const inputDialog = document.createElement('div');
      inputDialog.className = 'modal-dialog modern-modal';
      inputDialog.style.maxWidth = '350px';

      inputDialog.innerHTML = `
        <div class="modern-modal-header">
          <div class="modal-title-row">
            <i data-lucide="folder-plus" style="width: 20px; height: 20px; color: #007aff;"></i>
            <h3 class="modal-title" style="font-size: 16px;">新建分组</h3>
          </div>
          <button class="modal-close-btn" onclick="document.getElementById('newGroupInputOverlay').remove()">
            <i data-lucide="x" style="width: 18px; height: 18px;"></i>
          </button>
        </div>
        <div class="modern-modal-body" style="padding: 16px;">
          <input type="text" id="newGroupNameInput" placeholder="请输入分组名称" 
            style="width: 100%; padding: 10px 12px; border: 1px solid #e5e5ea; border-radius: 8px; font-size: 14px; background: var(--glass-bg, rgba(255, 255, 255, 0.65));">
        </div>
        <div class="modern-modal-footer" style="padding: 12px 16px;">
          <button class="btn btn-secondary" style="padding: 8px 16px;" onclick="document.getElementById('newGroupInputOverlay').remove()">取消</button>
          <button class="btn btn-primary" id="confirmNewGroupBtn" style="padding: 8px 16px;">确定</button>
        </div>
      `;

      inputOverlay.appendChild(inputDialog);
      document.body.appendChild(inputOverlay);

      // 初始化图标
      if (typeof lucide !== 'undefined') lucide.createIcons();

      // 聚焦输入框
      setTimeout(() => {
        const input = document.getElementById('newGroupNameInput');
        if (input) input.focus();
      }, 100);

      // 回车键确认
      document.getElementById('newGroupNameInput').onkeypress = (e) => {
        if (e.key === 'Enter') {
          document.getElementById('confirmNewGroupBtn').click();
        }
      };

      // 确认按钮事件
      document.getElementById('confirmNewGroupBtn').onclick = async () => {
        const newGroupName = document.getElementById('newGroupNameInput').value.trim();
        if (!newGroupName) {
          showCustomAlert('请输入分组名称', 'warning');
          return;
        }

        try {
          const result = await window.ipcRenderer.invoke('add-account-group', newGroupName);
          if (result.success) {
            inputOverlay.remove();
            // 更新自定义下拉框
            const dropdown = document.getElementById('batchPasteGroupDropdown');
            if (dropdown) {
              // 添加新选项到下拉菜单
              const newOption = document.createElement('div');
              newOption.className = 'custom-select-option';
              newOption.dataset.value = newGroupName;
              newOption.setAttribute('onclick', `AccountManager.selectBatchPasteGroup('${newGroupName}')`);
              newOption.style.cssText = 'padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;';
              newOption.setAttribute('onmouseover', "this.style.background='rgba(0, 122, 255, 0.1)'");
              newOption.setAttribute('onmouseout', "this.style.background='transparent'");
              newOption.innerHTML = `<i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>${newGroupName}`;
              dropdown.appendChild(newOption);
              // 刷新图标
              if (typeof lucide !== 'undefined') lucide.createIcons();
            }
            // 选中新创建的分组
            AccountManager.selectBatchPasteGroup(newGroupName);
            if (typeof showToast === 'function') {
              showToast(`分组 "${newGroupName}" 创建成功`, 'success');
            }
          } else {
            showCustomAlert(result.error || '创建分组失败', 'error');
          }
        } catch (e) {
          showCustomAlert('创建分组失败: ' + e.message, 'error');
        }
      };

      // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
      bindSafeOverlayClose(inputOverlay, () => inputOverlay.remove());
    };

    // 聚焦到文本域
    setTimeout(() => {
      const textarea = document.getElementById('batchPasteTextarea');
      if (textarea) textarea.focus();
    }, 100);

    // 确定按钮事件
    document.getElementById('confirmBatchPasteBtn').onclick = () => {
      this.processBatchPaste();
    };

    // 加载并应用保存的复选框偏好
    const batchPreferences = await this.loadAutoGetPreferences('batch');
    const autoGetTokenBatchCheckbox = document.getElementById('autoGetTokenBatch');
    const autoGetCreditsBatchCheckbox = document.getElementById('autoGetCreditsBatch');

    if (autoGetTokenBatchCheckbox) {
      autoGetTokenBatchCheckbox.checked = batchPreferences.autoGetToken;
    }
    if (autoGetCreditsBatchCheckbox) {
      autoGetCreditsBatchCheckbox.checked = batchPreferences.autoGetCredits;
    }

    // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
    bindSafeOverlayClose(overlay, () => overlay.remove());
  },

  /**
   * 处理批量粘贴
   */
  async processBatchPaste() {
    const textarea = document.getElementById('batchPasteTextarea');
    if (!textarea) {
      showCustomAlert('找不到输入框', 'error');
      return;
    }

    const content = textarea.value.trim();
    if (!content) {
      showCustomAlert('请输入账号数据', 'warning');
      return;
    }

    // 获取复选框状态
    const autoGetToken = document.getElementById('autoGetTokenBatch')?.checked || false;
    const autoGetCredits = document.getElementById('autoGetCreditsBatch')?.checked || false;

    // 保存用户的复选框选择偏好到配置
    await this.saveAutoGetPreferences('batch', { autoGetToken, autoGetCredits });

    // 获取选中的分组
    const groupSelect = document.getElementById('batchPasteGroupSelect');
    const selectedGroup = groupSelect ? groupSelect.value : '默认分组';

    // 解析账号数据
    const accounts = this.parseBatchPasteContent(content);

    if (accounts.length === 0) {
      showCustomAlert('未解析到有效账号，请检查格式是否正确', 'warning');
      return;
    }

    // 显示处理进度弹窗
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modern-modal';
    dialog.style.maxWidth = '500px';

    dialog.innerHTML = `
      <div class="modern-modal-header">
        <div class="modal-title-row">
          <i data-lucide="loader-2" class="spinning" style="width: 24px; height: 24px; color: #007aff;"></i>
          <h3 class="modal-title">正在添加账号</h3>
        </div>
      </div>
      <div class="modern-modal-body">
        <div style="margin-bottom: 16px;">
          <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
            <span style="color: #86868b; font-size: 13px;">添加进度</span>
            <span id="batchPasteProgressText" style="color: #1d1d1f; font-size: 13px; font-weight: 500;">0/${accounts.length}</span>
          </div>
          <div style="height: 6px; background: #e5e5ea; border-radius: 3px; overflow: hidden;">
            <div id="batchPasteProgressBar" style="height: 100%; background: linear-gradient(90deg, #007aff, #5ac8fa); width: 0%; transition: width 0.3s;"></div>
          </div>
        </div>
        
        <div id="batchPasteLogContainer" style="background: #1d1d1f; border-radius: 8px; padding: 12px; height: 200px; overflow-y: auto; font-family: 'Monaco', 'Menlo', monospace; font-size: 11px; line-height: 1.5;">
          <div style="color: #34c759;">开始批量添加账号到分组【${selectedGroup}】...</div>
        </div>
      </div>
      <div class="modern-modal-footer">
        <div id="batchPasteStatus" style="flex: 1; text-align: left; color: #86868b; font-size: 13px;">
          正在处理...
        </div>
        <button class="btn btn-secondary" id="closeBatchPasteModal" style="display: none;">
          <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          关闭
        </button>
      </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    const logContainer = document.getElementById('batchPasteLogContainer');
    const progressBar = document.getElementById('batchPasteProgressBar');
    const progressText = document.getElementById('batchPasteProgressText');
    const statusEl = document.getElementById('batchPasteStatus');
    const closeBtn = document.getElementById('closeBatchPasteModal');

    // 添加日志函数
    function addLog(message, type = 'info') {
      const colors = {
        success: '#34c759',
        error: '#ff3b30',
        warning: '#ff9500',
        info: '#ffffff'
      };
      const log = document.createElement('div');
      log.style.color = colors[type] || colors.info;
      log.textContent = message;
      logContainer.appendChild(log);
      logContainer.scrollTop = logContainer.scrollHeight;
    }

    // 批量添加账号
    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < accounts.length; i++) {
      const account = accounts[i];

      try {
        // 添加账号时包含分组信息
        const result = await window.ipcRenderer.invoke('add-account', {
          email: account.email,
          password: account.password,
          group: selectedGroup
        });

        if (result.success) {
          successCount++;

          // 根据用户选择决定是否自动获取 Token 和积分
          if (autoGetToken || autoGetCredits) {
            const tasks = [];
            if (autoGetToken) tasks.push('Token');
            if (autoGetCredits) tasks.push('积分');
            addLog(`✓ ${account.email} 添加成功，正在获取${tasks.join('和')}...`, 'success');

            try {
              const addedAccount = result.account;
              const autoLoginResult = await window.ipcRenderer.invoke('auto-login-and-refresh', {
                email: addedAccount.email,
                password: addedAccount.password || account.password,
                accountId: addedAccount.id,
                getToken: autoGetToken,
                getCredits: autoGetCredits
              });

              if (autoLoginResult.success) {
                const successTasks = [];
                if (autoGetToken) successTasks.push('Token');
                if (autoGetCredits) successTasks.push('积分');
                addLog(`✓ ${account.email} ${successTasks.join('和')}获取成功`, 'success');
              } else {
                // 打印具体的失败原因，方便排查
                const failedTasks = [];
                if (autoGetToken) failedTasks.push('Token');
                if (autoGetCredits) failedTasks.push('积分');
                const errorDetail = autoLoginResult.error || '未知错误';
                addLog(`⚠ ${account.email} ${failedTasks.join('和')}获取失败: ${errorDetail}`, 'warning');
                console.warn(`[批量添加] ${account.email} 自动获取失败:`, errorDetail);
              }
            } catch (autoGetError) {
              const failedTasks = [];
              if (autoGetToken) failedTasks.push('Token');
              if (autoGetCredits) failedTasks.push('积分');
              addLog(`⚠ ${account.email} ${failedTasks.join('和')}获取失败(异常): ${autoGetError.message}`, 'warning');
              console.error(`[批量添加] ${account.email} 自动获取异常:`, autoGetError);
            }
          } else {
            addLog(`✓ ${account.email} 添加成功`, 'success');
          }
        } else {
          failCount++;
          addLog(`✗ ${account.email} 添加失败: ${result.error || '未知错误'}`, 'error');
        }
      } catch (error) {
        failCount++;
        addLog(`✗ ${account.email} 添加失败: ${error.message}`, 'error');
      }

      // 更新进度
      const progress = Math.round(((i + 1) / accounts.length) * 100);
      progressBar.style.width = progress + '%';
      progressText.textContent = `${i + 1}/${accounts.length}`;
    }

    // 完成处理
    statusEl.textContent = `完成：成功 ${successCount} 个，失败 ${failCount} 个`;
    closeBtn.style.display = 'block';

    closeBtn.onclick = () => {
      overlay.remove();
      // 关闭输入弹窗
      const inputOverlay = document.querySelector('.modal-overlay.active');
      if (inputOverlay && inputOverlay.querySelector('#batchPasteTextarea')) {
        inputOverlay.remove();
      }
      // 刷新账号列表
      this.loadAccounts();
      // 显示提示
      if (typeof showToast === 'function') {
        showToast(`批量添加完成：成功 ${successCount} 个，失败 ${failCount} 个`, successCount > 0 ? 'success' : 'warning');
      }
    };
  },

  /**
   * 解析批量粘贴内容
   *
   * 万法识号 v2.7（移植自 rt-flow 2.7.0）：
   *   - 紧贴/分隔: email password / email:pass / email----pass / email|pass / email,pass / email\tpass
   *   - 反序: pass email
   *   - JSON 单行: {"email":"x","password":"y"}
   *   - 多行标签: 邮箱:x / 密码:y / 账号:x / 卡号1:x / 卡密1:y / Email:x / Password:y / 全角分隔
   *   - 标签数字编号 + 微信噪声免疫
   *
   * 解析失败时回退到原"空格/Tab 分隔"逻辑，保证旧粘贴格式不丢
   *
   * @param {string} content - 粘贴的内容
   * @returns {Array} 账号数组 [{email, password}, ...]
   */
  parseBatchPasteContent(content) {
    // 优先用万法识号
    if (typeof window !== 'undefined' && window.AccountTextParser && typeof window.AccountTextParser.parseAccountText === 'function') {
      try {
        const parsed = window.AccountTextParser.parseAccountText(content);
        if (parsed && (Array.isArray(parsed.accounts) && parsed.accounts.length > 0 || Array.isArray(parsed.githubAccounts) && parsed.githubAccounts.length > 0)) {
          const ghAccs = (parsed.githubAccounts || []);
          console.log(`[批量粘贴·万法识号] 解析: ${parsed.accounts.length} 账号 + ${ghAccs.length} GitHub账号 + ${(parsed.tokens || []).length} token`);
          // 邮密 + GitHub 三段式都返回（GitHub 用 username 做 email，附带 totpSecret）
          const result = parsed.accounts.map(a => ({ email: a.email, password: a.password }));
          for (const g of ghAccs) {
            result.push({ email: g.username, password: g.password, totpSecret: g.totpSecret });
          }
          return result;
        }
      } catch (e) {
        console.warn('[批量粘贴·万法识号] 解析异常，回退原逻辑:', e && e.message);
      }
    }

    // ===== 兜底：原"空格/Tab 分隔"逻辑 =====
    const accounts = [];
    const lines = content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // 跳过空行
      if (!line) continue;

      let email = '';
      let password = '';

      // 优先检查制表符分隔（用户示例格式）
      if (line.includes('\t')) {
        const tabParts = line.split('\t');
        if (tabParts.length >= 2) {
          email = tabParts[0].trim();
          password = tabParts.slice(1).join('\t').trim(); // 密码可能包含制表符，保留所有剩余部分
        }
      } else {
        // 使用空格分割
        const spaceParts = line.split(/\s+/);
        if (spaceParts.length >= 2) {
          email = spaceParts[0].trim();
          password = spaceParts.slice(1).join(' ').trim(); // 密码可能包含空格，保留所有剩余部分
        }
      }

      // 验证邮箱格式（简单验证）
      if (email && password && email.includes('@')) {
        accounts.push({ email, password });
      }
    }

    return accounts;
  },

  /**
   * ============================================================
   * 智能导入：自动识别 Token / 邮箱密码并批量导入
   * 支持：Session Token / Auth1 Token / Refresh Token / 邮箱密码
   * ============================================================
   */

  /**
   * 检测单行内容的类型（仅用于不带标签的行）
   * @param {string} line 单行内容
   * @returns {{ type: string, label: string, email?: string, password?: string }}
   */
  detectSmartImportLineType(line) {
    const trimmed = (line || '').trim();
    if (!trimmed) return { type: 'unknown', label: '空行' };

    // 1. Devin Session Token
    if (trimmed.startsWith('devin-session-token$')) {
      return { type: 'session_token', label: 'Session Token' };
    }
    // 2. Auth1 Token
    if (trimmed.startsWith('auth1_') && trimmed.length >= 20) {
      return { type: 'auth1_token', label: 'Auth1 Token' };
    }
    // 3. 邮箱密码（先于 refresh token 以免包含 @ 的 token 误判）
    const emailMatch = trimmed.match(/^([A-Za-z0-9._+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,})/);
    if (emailMatch) {
      const email = emailMatch[1];
      let rest = trimmed.slice(email.length).replace(/^[\-:,;\s\t]+/, '').trim();
      if (rest) return { type: 'email_password', label: '邮箱+密码', email, password: rest };
      // 纯邮箱（无密码），可能是标签行的值
      return { type: 'email_only', label: '邮箱', email };
    }
    // 4. Firebase Refresh Token / JWT
    if (trimmed.length > 100 && !trimmed.includes(' ') && !trimmed.includes('@')
        && !trimmed.startsWith('devin-') && !trimmed.startsWith('auth1_')) {
      return { type: 'refresh_token', label: 'Refresh Token' };
    }
    if (/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed) && trimmed.length > 100) {
      return { type: 'refresh_token', label: 'ID Token / JWT' };
    }

    return { type: 'unknown', label: '未知格式' };
  },

  /**
   * 将粘贴内容预解析为结构化条目（支持带标签配对 + 单行混合格式）
   *
   * 支持的格式：
   *   1. 单行: devin-session-token$...
   *   2. 单行: auth1_...
   *   3. 单行: email password  /  email:password  /  email----password
   *   4. 配对: 邮箱：xxx \n Token：auth1_xxx  或 Token：devin-session-token$xxx
   *   5. 配对: 邮箱：xxx \n 密码：xxx
   *   6. 单标签: Token：auth1_xxx（无邮箱）
   *   7. 长 token 串（Refresh Token / JWT）
   *
   * @param {string} content 原始粘贴内容
   * @returns {Array<{ type: string, label: string, email?: string, password?: string, token?: string, raw?: string }>}
   */
  parseSmartImportEntries(content) {
    // ========== 万法识号 v2.7 优先解析 ==========
    // 单行 6 级分隔符降级 + JSON + 标签词典广覆盖 + 双向配对 + 含@密码守一 + 微信噪声免疫
    // 解析到 ≥1 个账号或 token 即直接接管，跳过下方旧逐行标签检测
    if (typeof window !== 'undefined' && window.AccountTextParser && typeof window.AccountTextParser.parseAccountText === 'function') {
      try {
        const parsed = window.AccountTextParser.parseAccountText(content);
        const pAccs = (parsed && parsed.accounts) || [];
        const pTks = (parsed && parsed.tokens) || [];
        const pPairs = (parsed && parsed.tokenPairs) || [];
        const pGh = (parsed && parsed.githubAccounts) || [];
        if (pAccs.length > 0 || pTks.length > 0 || pPairs.length > 0 || pGh.length > 0) {
          console.log(`[智能导入·万法识号] 解析: ${pAccs.length} 账号 + ${pGh.length} GitHub账号 + ${pTks.length} token + ${pPairs.length} pair`);
          const omniEntries = [];
          for (const a of pAccs) {
            omniEntries.push({
              type: 'email_password',
              label: '万法·邮箱+密码',
              email: a.email,
              password: a.password,
              raw: `${a.email} ${a.password}`
            });
          }
          // 邮箱+Token 标签配对：复用现有 email_token 处理路径（带 email hint）
          for (const p of pPairs) {
            omniEntries.push({
              type: 'email_token',
              label: '万法·邮箱+Token',
              email: p.email,
              token: p.token,
              raw: `${p.email} ${p.token}`
            });
          }
          for (const tk of pTks) {
            // 利用 classifyToken 区分 session / auth1 / refresh，便于下游 processSmartImport 分流
            const sub = (window.AccountTextParser.classifyToken && window.AccountTextParser.classifyToken(tk)) || 'unknown';
            let typeLabel = 'token_only';
            let label = '万法·Token';
            if (sub === 'session') {
              typeLabel = 'session_token';
              label = '万法·Session Token';
            } else if (sub === 'auth1') {
              typeLabel = 'auth1_token';
              label = '万法·Auth1 Token';
            } else if (sub === 'refresh') {
              typeLabel = 'refresh_token';
              label = '万法·Refresh Token';
            }
            omniEntries.push({ type: typeLabel, label, token: tk, raw: tk });
          }
          // GitHub 三段式账号
          for (const g of pGh) {
            omniEntries.push({
              type: 'github_account',
              label: '万法·GitHub账号',
              email: g.username,
              password: g.password,
              totpSecret: g.totpSecret,
              raw: `${g.username}----${g.password}----${g.totpSecret}`
            });
          }
          return omniEntries;
        }
      } catch (e) {
        console.warn('[智能导入·万法识号] 解析异常，回退原逻辑:', e && e.message);
      }
    }

    // ========== 兜底：原逐行标签检测（万法识号未识别时启用） ==========
    const lines = (content || '').split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
    const entries = [];
    let i = 0;

    // 标签正则（中英文冒号都兼容）
    const emailLabelRe = /^(?:邮箱|email|mail|账号|account|用户名|username)\s*[：:]\s*(.+)/i;
    const tokenLabelRe = /^(?:token|令牌|密钥|session[_\s]?token|auth[_\s]?token|session|apikey|api[_\s]?key)\s*[：:]\s*(.+)/i;
    const passLabelRe  = /^(?:密码|password|pass|pwd)\s*[：:]\s*(.+)/i;

    while (i < lines.length) {
      const line = lines[i];

      // --- 匹配带标签的邮箱行 ---
      const emailLabelMatch = line.match(emailLabelRe);
      if (emailLabelMatch) {
        const email = emailLabelMatch[1].trim();
        // 向后看一行，尝试配对
        if (i + 1 < lines.length) {
          const nextLine = lines[i + 1];
          const tokenMatch = nextLine.match(tokenLabelRe);
          const passMatch  = nextLine.match(passLabelRe);

          if (tokenMatch) {
            const tokenVal = tokenMatch[1].trim();
            entries.push({ type: 'email_token', label: '邮箱+Token', email, token: tokenVal });
            i += 2;
            continue;
          } else if (passMatch) {
            entries.push({ type: 'email_password', label: '邮箱+密码', email, password: passMatch[1].trim() });
            i += 2;
            continue;
          }
        }
        // 邮箱行后面没有配对行 → 仅邮箱
        entries.push({ type: 'email_only', label: '邮箱(无密码)', email, raw: line });
        i++;
        continue;
      }

      // --- 匹配带标签的 Token 行（无邮箱配对） ---
      const tokenLabelMatch = line.match(tokenLabelRe);
      if (tokenLabelMatch) {
        const tokenVal = tokenLabelMatch[1].trim();
        entries.push({ type: 'token_only', label: 'Token', token: tokenVal });
        i++;
        continue;
      }

      // --- 匹配带标签的密码行（无邮箱配对，跳过） ---
      const passLabelMatch = line.match(passLabelRe);
      if (passLabelMatch) {
        entries.push({ type: 'unknown', label: '密码行(缺邮箱)', raw: line });
        i++;
        continue;
      }

      // --- 无标签，走单行检测 ---
      const det = this.detectSmartImportLineType(line);
      entries.push({ ...det, raw: line });
      i++;
    }

    return entries;
  },

  /**
   * 显示邮箱验证码登录表单弹窗（仅用于无密码登录导入已有账号）
   * 适用场景：SSO 迁移 / 忘记密码 / Google・GitHub 登录过的账号
   */
  async showEmailCodeLoginForm() {
    // 状态（固定为 windsurf_side + login）
    this._emailCodeState = {
      step: 0,                // 0=输入邮箱, 1=输入验证码
      emailVerificationToken: '',
      loading: false
    };

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.id = 'emailCodeOverlay';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modern-modal';
    dialog.style.cssText = 'max-width: 500px; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden;';

    dialog.innerHTML = AccountManager._buildEmailCodeLoginHTML();
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    if (typeof lucide !== 'undefined') lucide.createIcons();

    // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
    bindSafeOverlayClose(overlay, () => overlay.remove());

    // 绑定事件
    AccountManager._bindEmailCodeLoginEvents();
  },

  /**
   * 构建邮箱验证码登录弹窗 HTML
   */
  _buildEmailCodeLoginHTML() {
    const s = AccountManager._emailCodeState;
    const isStep0 = s.step === 0;

    return `
      <div class="modern-modal-header" style="flex-shrink: 0;">
        <div class="modal-title-row">
          <i data-lucide="mail-check" style="width: 24px; height: 24px; color: #007aff;"></i>
          <h3 class="modal-title">验证码登录</h3>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('emailCodeOverlay').remove()">
          <i data-lucide="x" style="width: 20px; height: 20px;"></i>
        </button>
      </div>
      <div class="modern-modal-body" style="flex: 1; overflow-y: auto; overflow-x: hidden; min-height: 0;">
        <!-- 步骤指示器 -->
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 16px; padding: 8px 12px; background: rgba(0, 122, 255, 0.06); border-radius: 8px;">
          <div style="width: 24px; height: 24px; border-radius: 50%; background: ${isStep0 ? '#007aff' : '#34c759'}; color: white; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700;">1</div>
          <span style="font-size: 12px; color: ${isStep0 ? '#007aff' : '#34c759'}; font-weight: 500;">发送验证码</span>
          <i data-lucide="arrow-right" style="width: 14px; height: 14px; color: #86868b;"></i>
          <div style="width: 24px; height: 24px; border-radius: 50%; background: ${!isStep0 ? '#007aff' : '#e5e5ea'}; color: ${!isStep0 ? 'white' : '#86868b'}; display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700;">2</div>
          <span style="font-size: 12px; color: ${!isStep0 ? '#007aff' : '#86868b'}; font-weight: 500;">完成登录</span>
        </div>

        <!-- 说明 -->
        <div style="margin-bottom: 12px; padding: 10px 12px; background: rgba(0, 122, 255, 0.06); border: 1px solid rgba(0, 122, 255, 0.15); border-radius: 8px; font-size: 12px; color: var(--text-main, #1d1d1f); line-height: 1.5;">
          <b>无密码登录</b>：适用已有 Devin 账号但无密码的场景（SSO 迁移 / 忘记密码 / Google・GitHub 登录过的账号），通过邮箱验证码登录并添加。<strong>此处仅能作为账号导入</strong>。
        </div>

        ${isStep0 ? AccountManager._buildEmailCodeLoginStep0() : AccountManager._buildEmailCodeLoginStep1()}
      </div>
      <div class="modern-modal-footer" style="flex-shrink: 0;">
        ${!isStep0 ? '<button class="btn btn-secondary" id="emailCodeBackBtn"><i data-lucide="arrow-left" style="width: 16px; height: 16px;"></i> 上一步</button>' : ''}
        <button class="btn btn-secondary" onclick="document.getElementById('emailCodeOverlay').remove()">
          <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          取消
        </button>
        <button class="btn btn-primary" id="emailCodeSubmitBtn">
          <i data-lucide="${isStep0 ? 'send' : 'check-circle'}" style="width: 16px; height: 16px;"></i>
          ${isStep0 ? '发送验证码' : '完成登录'}
        </button>
      </div>
    `;
  },

  /**
   * Step 0：输入邮箱
   */
  _buildEmailCodeLoginStep0() {
    return `
      <div style="margin-bottom: 12px;">
        <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">邮箱：</label>
        <input type="email" id="emailCodeEmail" placeholder="请输入您的邮箱"
          style="width: 100%; padding: 10px 12px; border: 1px solid var(--border-color, #e5e5ea); border-radius: 8px; font-size: 13px; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); color: var(--text-main, #1d1d1f); box-sizing: border-box;">
      </div>
    `;
  },

  /**
   * Step 1：输入验证码
   */
  _buildEmailCodeLoginStep1() {
    const savedEmail = document.getElementById('emailCodeEmail')?.value || '';

    return `
      <!-- 邮箱回显 -->
      <div style="margin-bottom: 12px;">
        <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">邮箱：</label>
        <input type="email" value="${savedEmail}" disabled
          style="width: 100%; padding: 10px 12px; border: 1px solid var(--border-color, #e5e5ea); border-radius: 8px; font-size: 13px; background: rgba(0, 0, 0, 0.04); color: var(--text-secondary, #86868b); box-sizing: border-box;">
        <input type="hidden" id="emailCodeEmailSaved" value="${savedEmail}">
      </div>

      <!-- 验证码输入 -->
      <div style="margin-bottom: 12px;">
        <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">验证码：</label>
        <input type="text" id="emailCodeOtp" placeholder="请输入邮箱中的 6 位验证码" maxlength="10"
          style="width: 100%; padding: 10px 12px; border: 1px solid var(--border-color, #e5e5ea); border-radius: 8px; font-size: 13px; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); color: var(--text-main, #1d1d1f); box-sizing: border-box; letter-spacing: 4px; font-weight: 600;">
      </div>

      <!-- 成功提示 -->
      <div style="padding: 8px 12px; background: rgba(52, 199, 89, 0.08); border: 1px solid rgba(52, 199, 89, 0.2); border-radius: 8px; font-size: 12px; color: #34c759; font-weight: 500;">
        ✅ 验证码已发送至 ${savedEmail}
      </div>
    `;
  },

  /**
   * 绑定邮箱验证码登录弹窗事件
   */
  _bindEmailCodeLoginEvents() {
    const self = AccountManager;

    // 上一步按钮
    const backBtn = document.getElementById('emailCodeBackBtn');
    if (backBtn) {
      backBtn.onclick = () => {
        self._emailCodeState.step = 0;
        self._refreshEmailCodeLoginDialog();
      };
    }

    // 提交按钮
    const submitBtn = document.getElementById('emailCodeSubmitBtn');
    if (submitBtn) {
      submitBtn.onclick = () => self._handleEmailCodeLoginSubmit();
    }
  },

  /**
   * 刷新弹窗 HTML
   */
  _refreshEmailCodeLoginDialog() {
    const overlay = document.getElementById('emailCodeOverlay');
    if (!overlay) return;
    const dialog = overlay.querySelector('.modal-dialog');
    if (!dialog) return;

    // 保存当前邮箱值
    const emailInput = document.getElementById('emailCodeEmail');
    const savedEmail = emailInput ? emailInput.value : '';

    dialog.innerHTML = AccountManager._buildEmailCodeLoginHTML();
    if (typeof lucide !== 'undefined') lucide.createIcons();
    AccountManager._bindEmailCodeLoginEvents();

    // 恢复邮箱值
    const newEmailInput = document.getElementById('emailCodeEmail');
    if (newEmailInput && savedEmail) newEmailInput.value = savedEmail;
  },

  /**
   * 处理邮箱验证码登录提交
   */
  async _handleEmailCodeLoginSubmit() {
    const s = AccountManager._emailCodeState;
    if (s.loading) return;

    const submitBtn = document.getElementById('emailCodeSubmitBtn');
    const setLoading = (loading) => {
      s.loading = loading;
      if (submitBtn) {
        submitBtn.disabled = loading;
        submitBtn.style.opacity = loading ? '0.6' : '1';
      }
    };

    if (s.step === 0) {
      // Step 0：发送验证码（Windsurf 侧 login 模式）
      const emailInput = document.getElementById('emailCodeEmail');
      const email = (emailInput?.value || '').trim();
      if (!email || !email.includes('@')) {
        showToast('请输入有效的邮箱地址', 'warning');
        return;
      }

      setLoading(true);
      try {
        const result = await window.ipcRenderer.invoke('devin-email-start', { email, mode: 'login', product: 'Windsurf' });

        if (!result.success) {
          if (result.error && /no account found/i.test(result.error)) {
            showToast('该邮箱尚未注册，请先到「批量注册」→「协议注册」注册账号', 'warning');
            setLoading(false);
            return;
          }
          showToast(result.error || '发送验证码失败', 'error');
          setLoading(false);
          return;
        }

        s.emailVerificationToken = result.email_verification_token;
        s.step = 1;
        showToast(`验证码已发送至 ${email}`, 'success');
        AccountManager._refreshEmailCodeLoginDialog();
      } catch (e) {
        showToast(`发送验证码异常: ${e.message}`, 'error');
      } finally {
        setLoading(false);
      }
    } else {
      // Step 1：提交验证码完成登录
      const email = document.getElementById('emailCodeEmailSaved')?.value || '';
      const code = (document.getElementById('emailCodeOtp')?.value || '').trim();

      if (!code) {
        showToast('请输入验证码', 'warning');
        return;
      }

      setLoading(true);
      try {
        const result = await window.ipcRenderer.invoke('devin-email-register', {
          source: 'windsurf_side',
          email,
          emailVerificationToken: s.emailVerificationToken,
          code,
          mode: 'login',
          group: '默认分组'
        });

        if (result.success) {
          showToast(`账号 ${result.account?.email || email} 添加成功！`, 'success');
          document.getElementById('emailCodeOverlay')?.remove();
          // 刷新账号列表
          try {
            await AccountManager.loadAccounts();
            await AccountManager.renderAccountList();
          } catch (_e) { /* 非致命 */ }
        } else {
          showToast(result.error || '验证码登录失败', 'error');
        }
      } catch (e) {
        showToast(`操作异常: ${e.message}`, 'error');
      } finally {
        setLoading(false);
      }
    }
  },

  /**
   * 显示智能导入表单弹窗
   */
  async showSmartImportForm() {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.id = 'smartImportOverlay';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modern-modal';
    dialog.style.cssText = 'max-width: 620px; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden;';

    dialog.innerHTML = `
      <div class="modern-modal-header" style="flex-shrink: 0;">
        <div class="modal-title-row">
          <i data-lucide="sparkles" style="width: 24px; height: 24px; color: #007aff;"></i>
          <h3 class="modal-title">智能导入</h3>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('smartImportOverlay').remove()">
          <i data-lucide="x" style="width: 20px; height: 20px;"></i>
        </button>
      </div>
      <div class="modern-modal-body" style="flex: 1; overflow-y: auto; overflow-x: hidden; min-height: 0;">
        <div style="margin-bottom: 16px;">
          <h4 style="font-size: 14px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">粘贴即识别，支持批量</h4>
          <p style="font-size: 12px; color: var(--text-secondary, #86868b); line-height: 1.6; margin: 0;">
            系统自动识别以下格式，可混合不同类型：<br>
            <span style="color: #007aff; font-weight: 500;">Session Token</span>：devin-session-token$... &nbsp;
            <span style="color: #007aff; font-weight: 500;">Auth1 Token</span>：auth1_&lt;52字符&gt;<br>
            <span style="color: #007aff; font-weight: 500;">Refresh Token</span>：Firebase 刷新令牌 / JWT &nbsp;
            <span style="color: #007aff; font-weight: 500;">邮箱密码</span>：email----password 或 email:password<br>
            <span style="color: #007aff; font-weight: 500;">标签配对</span>：邮箱：xxx（换行）Token：auth1_xxx 或 密码：xxx
          </p>
        </div>

        <div style="margin-bottom: 12px;">
          <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">导入到分组：</label>
          <div id="smartImportGroupSelectContainer"></div>
        </div>

        <div style="margin-bottom: 12px;">
          <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">粘贴内容：</label>
          <textarea id="smartImportTextarea" placeholder="在此粘贴 Token / 邮箱密码 / GitHub三段式，支持批量和多种格式混合...&#10;&#10;示例 1（单行）：auth1_xxxxxx&#10;示例 2（标签配对）：&#10;邮箱：xxx@xxx.com&#10;Token：auth1_xxxxxx&#10;示例 3（GitHub）：username----password----totp_secret"
            style="width: 100%; min-height: 180px; padding: 12px; border: 1px solid var(--border-color, #e5e5ea); border-radius: 8px; font-size: 12px; font-family: 'Monaco', 'Menlo', 'Consolas', monospace; resize: vertical; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); color: var(--text-main, #1d1d1f); box-sizing: border-box;"></textarea>
        </div>

        <div id="smartImportDetectedInfo" style="display: none; margin-bottom: 12px; padding: 8px 12px; background: rgba(0, 122, 255, 0.08); border: 1px solid rgba(0, 122, 255, 0.2); border-radius: 8px; font-size: 12px; color: #007aff; font-weight: 500;"></div>

        <div class="form-tip" style="background: rgba(0, 122, 255, 0.06); border-color: rgba(0, 122, 255, 0.2); color: var(--text-secondary, #666);">
          <i data-lucide="info" style="width: 16px; height: 16px; flex-shrink: 0; color: #007aff;"></i>
          <span>Token 类型会自动调 GetCurrentUser 反查 email/apiKey 并入库，无需手动填写其他信息。</span>
        </div>
      </div>
      <div class="modern-modal-footer" style="flex-shrink: 0;">
        <button class="btn btn-secondary" onclick="document.getElementById('smartImportOverlay').remove()">
          <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          取消
        </button>
        <button class="btn btn-primary" id="confirmSmartImportBtn">
          <i data-lucide="sparkles" style="width: 16px; height: 16px;"></i>
          确认导入
        </button>
      </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    // 初始化图标
    if (typeof lucide !== 'undefined') lucide.createIcons();

    // 渲染分组选择器（复用通用组件，与手动添加/导入账号一致）
    await this._renderGroupSelectorInto('smartImportGroupSelectContainer', 'smartImport', { withAddButton: true });

    // 聚焦到文本域
    setTimeout(() => {
      const textarea = document.getElementById('smartImportTextarea');
      if (textarea) textarea.focus();
    }, 100);

    // 实时检测类型
    const textarea = document.getElementById('smartImportTextarea');
    const infoEl = document.getElementById('smartImportDetectedInfo');
    if (textarea && infoEl) {
      textarea.addEventListener('input', () => {
        const text = textarea.value || '';
        const entries = this.parseSmartImportEntries(text);
        // 过滤掉空行和纯 unknown
        const valid = entries.filter(e => e.type !== 'unknown');
        if (entries.length === 0) {
          infoEl.style.display = 'none';
          return;
        }
        if (valid.length === 1) {
          infoEl.style.display = 'block';
          infoEl.textContent = '识别类型: ' + valid[0].label;
        } else {
          // 批量统计
          const stats = {};
          let unknownCount = 0;
          for (const e of entries) {
            if (e.type !== 'unknown') {
              stats[e.label] = (stats[e.label] || 0) + 1;
            } else {
              unknownCount++;
            }
          }
          const parts = ['批量模式: 共 ' + valid.length + ' 条'];
          for (const key in stats) {
            parts.push(key + ' x' + stats[key]);
          }
          if (unknownCount > 0) parts.push('未识别 x' + unknownCount);
          infoEl.style.display = 'block';
          infoEl.textContent = parts.join(' | ');
        }
      });
    }

    // 确认按钮
    document.getElementById('confirmSmartImportBtn').onclick = () => {
      this.processSmartImport();
    };

    // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
    bindSafeOverlayClose(overlay, () => overlay.remove());
  },

  /**
   * 处理智能导入
   */
  async processSmartImport() {
    const textarea = document.getElementById('smartImportTextarea');
    if (!textarea) return;

    const content = textarea.value.trim();
    if (!content) {
      showCustomAlert('请输入要导入的内容', 'warning');
      return;
    }

    // 使用智能解析器（支持标签配对 + 单行混合）
    const entries = this.parseSmartImportEntries(content);
    // 过滤掉无法处理的条目
    const validEntries = entries.filter(e => e.type !== 'unknown');
    if (validEntries.length === 0) {
      showCustomAlert('未识别到可导入的内容，请检查格式', 'warning');
      return;
    }

    // 读取用户选择的目标分组（选择器为空或未加载时退到「默认分组」）
    const groupSelectEl = document.getElementById('smartImportGroupSelect');
    const selectedGroup = (groupSelectEl && groupSelectEl.value) ? groupSelectEl.value : '默认分组';

    // 关闭输入弹窗
    const inputOverlay = document.getElementById('smartImportOverlay');

    // 创建进度弹窗
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.id = 'smartImportProgressOverlay';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modern-modal';
    dialog.style.maxWidth = '550px';

    dialog.innerHTML = `
      <div class="modern-modal-header">
        <div class="modal-title-row">
          <i data-lucide="loader-2" class="spinning" style="width: 24px; height: 24px; color: #007aff;"></i>
          <h3 class="modal-title">智能导入中</h3>
        </div>
      </div>
      <div class="modern-modal-body">
        <div style="margin-bottom: 16px;">
          <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
            <span style="color: var(--text-secondary, #86868b); font-size: 13px;">导入进度</span>
            <span id="smartImportProgressText" style="color: var(--text-main, #1d1d1f); font-size: 13px; font-weight: 500;">0/${validEntries.length}</span>
          </div>
          <div style="height: 6px; background: var(--border-color, #e5e5ea); border-radius: 3px; overflow: hidden;">
            <div id="smartImportProgressBar" style="height: 100%; background: linear-gradient(90deg, #007aff, #5ac8fa); width: 0%; transition: width 0.3s;"></div>
          </div>
        </div>
        <div id="smartImportLogContainer" style="background: #1d1d1f; border-radius: 8px; padding: 12px; height: 220px; overflow-y: auto; font-family: 'Monaco', 'Menlo', monospace; font-size: 11px; line-height: 1.6;">
          <div style="color: #5ac8fa;">开始智能导入 ${validEntries.length} 条记录到分组【${escapeHtml(selectedGroup)}】...</div>
        </div>
      </div>
      <div class="modern-modal-footer">
        <div id="smartImportStatus" style="flex: 1; text-align: left; color: var(--text-secondary, #86868b); font-size: 13px;">正在处理...</div>
        <button class="btn btn-secondary" id="bgContinueSmartImportBtn" title="关闭弹窗，导入在后台继续">
          <i data-lucide="minimize-2" style="width: 16px; height: 16px;"></i>
          后台继续
        </button>
        <button class="btn btn-secondary" id="closeSmartImportModal" style="display: none;">
          <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          关闭
        </button>
      </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    if (inputOverlay) inputOverlay.remove();

    if (typeof lucide !== 'undefined') lucide.createIcons();

    // --- 后台继续：状态对象，保持跨弹窗引用 ---
    const bgState = {
      isBackground: false,      // 是否已切到后台模式
      logLines: [],             // 所有日志缓存（重新打开弹窗时回放）
      currentProgress: 0,
      total: validEntries.length,
      done: 0,
      successCount: 0,
      failCount: 0,
      finished: false
    };
    // 保存到 AccountManager 上，方便浮动条重新打开弹窗时访问
    this._smartImportBgState = bgState;

    let logContainer = document.getElementById('smartImportLogContainer');
    let progressBar = document.getElementById('smartImportProgressBar');
    let progressText = document.getElementById('smartImportProgressText');
    let statusEl = document.getElementById('smartImportStatus');
    let closeBtn = document.getElementById('closeSmartImportModal');
    let bgContinueBtn = document.getElementById('bgContinueSmartImportBtn');

    // 日志函数：同时写入 DOM（如果弹窗存在）和缓存
    function addLog(msg, type = 'info') {
      const colors = { success: '#34c759', error: '#ff3b30', warning: '#ff9500', info: '#ffffff' };
      bgState.logLines.push({ msg, type });
      const container = document.getElementById('smartImportLogContainer');
      if (container) {
        const el = document.createElement('div');
        el.style.color = colors[type] || colors.info;
        el.textContent = msg;
        container.appendChild(el);
        container.scrollTop = container.scrollHeight;
      }
    }

    // 更新浮动条进度
    function updateFloatingBar() {
      const bar = document.getElementById('smartImportFloatingBar');
      if (!bar) return;
      const pct = bgState.total > 0 ? Math.round((bgState.done / bgState.total) * 100) : 0;
      const progressFill = bar.querySelector('.si-float-progress-fill');
      const textEl = bar.querySelector('.si-float-text');
      if (progressFill) progressFill.style.width = pct + '%';
      if (textEl) {
        if (bgState.finished) {
          textEl.textContent = `导入完成：成功 ${bgState.successCount}，失败 ${bgState.failCount}`;
        } else {
          textEl.textContent = `智能导入中 ${bgState.done}/${bgState.total}`;
        }
      }
      // 完成后改变样式
      if (bgState.finished) {
        if (progressFill) progressFill.style.background = 'linear-gradient(90deg, #34c759, #30d158)';
        // 显示关闭按钮
        const closeFloatBtn = bar.querySelector('.si-float-close');
        if (closeFloatBtn) closeFloatBtn.style.display = 'flex';
      }
    }

    // 创建浮动状态条
    function createFloatingBar() {
      // 移除已有的
      const existing = document.getElementById('smartImportFloatingBar');
      if (existing) existing.remove();

      const bar = document.createElement('div');
      bar.id = 'smartImportFloatingBar';
      bar.style.cssText = 'position: fixed; bottom: 20px; right: 20px; z-index: 99999; background: rgba(29, 29, 31, 0.95); backdrop-filter: blur(20px); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 10px 14px; min-width: 240px; max-width: 320px; cursor: pointer; box-shadow: 0 8px 32px rgba(0,0,0,0.3); transition: transform 0.2s, box-shadow 0.2s;';
      bar.onmouseenter = () => { bar.style.transform = 'translateY(-2px)'; bar.style.boxShadow = '0 12px 40px rgba(0,0,0,0.4)'; };
      bar.onmouseleave = () => { bar.style.transform = 'translateY(0)'; bar.style.boxShadow = '0 8px 32px rgba(0,0,0,0.3)'; };

      const pct = bgState.total > 0 ? Math.round((bgState.done / bgState.total) * 100) : 0;
      bar.innerHTML = `
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px;">
          <div style="display: flex; align-items: center; gap: 6px;">
            <svg class="spinning" style="width: 14px; height: 14px; color: #5ac8fa;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>
            <span class="si-float-text" style="font-size: 12px; color: #e5e5ea; font-weight: 500;">智能导入中 ${bgState.done}/${bgState.total}</span>
          </div>
          <div class="si-float-close" style="display: none; width: 18px; height: 18px; align-items: center; justify-content: center; border-radius: 50%; background: rgba(255,255,255,0.1); cursor: pointer;" title="关闭">
            <svg style="width: 12px; height: 12px; color: #86868b;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </div>
        </div>
        <div style="height: 4px; background: rgba(255,255,255,0.1); border-radius: 2px; overflow: hidden;">
          <div class="si-float-progress-fill" style="height: 100%; background: linear-gradient(90deg, #007aff, #5ac8fa); width: ${pct}%; transition: width 0.3s;"></div>
        </div>
      `;

      // 点击浮动条 → 重新打开进度弹窗
      bar.onclick = (e) => {
        // 点击关闭按钮时不打开弹窗
        if (e.target.closest('.si-float-close')) {
          bar.remove();
          // 完成后刷新账号列表
          if (bgState.finished) {
            AccountManager.loadAccounts();
          }
          return;
        }
        AccountManager._reopenSmartImportProgress();
      };

      // 完成后显示关闭按钮
      if (bgState.finished) {
        const closeFloatBtn = bar.querySelector('.si-float-close');
        if (closeFloatBtn) closeFloatBtn.style.display = 'flex';
        const spinner = bar.querySelector('.spinning');
        if (spinner) {
          spinner.classList.remove('spinning');
          spinner.innerHTML = '<path d="M20 6L9 17l-5-5" stroke="#34c759" stroke-width="2" fill="none"/>';
        }
        const fill = bar.querySelector('.si-float-progress-fill');
        if (fill) fill.style.background = 'linear-gradient(90deg, #34c759, #30d158)';
      }

      document.body.appendChild(bar);
    }

    // 「后台继续」按钮事件
    if (bgContinueBtn) {
      bgContinueBtn.onclick = () => {
        bgState.isBackground = true;
        overlay.remove();
        createFloatingBar();
      };
    }

    let successCount = 0;
    let failCount = 0;

    for (let i = 0; i < validEntries.length; i++) {
      const entry = validEntries[i];
      const idx = i + 1;
      addLog(`[${idx}/${validEntries.length}] 类型: ${entry.label}`, 'info');

      try {
        // ---- 辅助：判断 token 值的子类型 ----
        function getTokenSubType(tokenVal) {
          if (!tokenVal) return 'unknown';
          if (tokenVal.startsWith('devin-session-token$')) return 'session_token';
          if (tokenVal.startsWith('auth1_') && tokenVal.length >= 20) return 'auth1_token';
          if (tokenVal.length > 100 && !tokenVal.includes(' ') && !tokenVal.includes('@')) return 'refresh_token';
          return 'unknown';
        }

        // ---- 按类型分发处理 ----
        if (entry.type === 'session_token' || entry.type === 'auth1_token') {
          // 单行 Token → 走主进程 IPC
          addLog(`  正在通过主进程处理 Token...`, 'info');
          const tokenVal = entry.raw?.trim() || '';
          const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
            sessionToken: tokenVal,
            email: '',
            group: selectedGroup
          });
          if (result.success) {
            successCount++;
            addLog(`✓ ${result.account?.email || '未知'} 导入成功`, 'success');
          } else {
            failCount++;
            addLog(`✗ Token 导入失败: ${result.error || '未知错误'}`, 'error');
          }

        } else if (entry.type === 'email_token') {
          // 邮箱+Token 配对（如 "邮箱：xxx\nToken：auth1_xxx"）
          const tokenVal = entry.token || '';
          const subType = getTokenSubType(tokenVal);
          addLog(`  邮箱: ${entry.email}, Token子类型: ${subType}`, 'info');

          if (subType === 'session_token' || subType === 'auth1_token') {
            // 走主进程 IPC，带上已知邮箱
            addLog(`  正在通过主进程处理 Token...`, 'info');
            const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
              sessionToken: tokenVal,
              email: entry.email,
              group: selectedGroup
            });
            if (result.success) {
              successCount++;
              addLog(`✓ ${result.account?.email || entry.email} 导入成功`, 'success');
            } else {
              failCount++;
              addLog(`✗ ${entry.email} 导入失败: ${result.error || '未知错误'}`, 'error');
            }
          } else if (subType === 'refresh_token') {
            // Refresh Token 需要先刷新
            addLog(`  正在刷新 Token...`, 'info');
            try {
              const AccountLoginClass = require('./js/accountLogin');
              const accountLogin = new AccountLoginClass();
              const refreshResult = await accountLogin.refreshFirebaseToken(tokenVal);
              if (!refreshResult || !refreshResult.idToken) throw new Error('刷新后未获得 idToken');
              addLog(`  Token 刷新成功，正在入库...`, 'info');
              const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
                sessionToken: refreshResult.idToken,
                email: entry.email,
                group: selectedGroup
              });
              if (result.success) {
                successCount++;
                addLog(`✓ ${result.account?.email || entry.email} 导入成功`, 'success');
              } else {
                failCount++;
                addLog(`✗ 导入失败: ${result.error || '未知'}`, 'error');
              }
            } catch (e) {
              failCount++;
              addLog(`✗ Token 刷新失败: ${e.message}`, 'error');
            }
          } else {
            // Token 格式未识别，当作密码兜底
            addLog(`  Token 格式未识别，尝试当作密码处理...`, 'warning');
            const saveResult = await window.ipcRenderer.invoke('add-account', {
              email: entry.email, password: tokenVal, group: selectedGroup
            });
            if (saveResult.success) {
              successCount++;
              addLog(`✓ ${entry.email} 已入库（作为邮箱+密码）`, 'success');
            } else {
              failCount++;
              addLog(`✗ ${entry.email} 添加失败: ${saveResult.error || '未知'}`, 'error');
            }
          }

        } else if (entry.type === 'token_only') {
          // 单标签 Token 行（如 "Token：auth1_xxx"）
          const tokenVal = entry.token || '';
          const subType = getTokenSubType(tokenVal);
          if (subType === 'session_token' || subType === 'auth1_token') {
            addLog(`  正在通过主进程处理 Token...`, 'info');
            const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
              sessionToken: tokenVal, email: '', group: selectedGroup
            });
            if (result.success) {
              successCount++;
              addLog(`✓ ${result.account?.email || '未知'} 导入成功`, 'success');
            } else {
              failCount++;
              addLog(`✗ Token 导入失败: ${result.error || '未知错误'}`, 'error');
            }
          } else {
            failCount++;
            addLog(`✗ Token 格式未识别: ${tokenVal.substring(0, 40)}...`, 'error');
          }

        } else if (entry.type === 'refresh_token') {
          // 单行 Refresh Token / JWT
          addLog(`  正在刷新 Refresh Token...`, 'info');
          try {
            const AccountLoginClass = require('./js/accountLogin');
            const accountLogin = new AccountLoginClass();
            const refreshResult = await accountLogin.refreshFirebaseToken((entry.raw || '').trim());
            if (!refreshResult || !refreshResult.idToken) throw new Error('刷新后未获得 idToken');
            addLog(`  Token 刷新成功，正在入库...`, 'info');
            const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
              sessionToken: refreshResult.idToken, email: '', group: selectedGroup
            });
            if (result.success) {
              successCount++;
              addLog(`✓ ${result.account?.email || '未知'} 导入成功`, 'success');
            } else {
              failCount++;
              addLog(`✗ 导入失败: ${result.error || '未知错误'}`, 'error');
            }
          } catch (refreshErr) {
            failCount++;
            addLog(`✗ Token 刷新失败: ${refreshErr.message}`, 'error');
          }

        } else if (entry.type === 'email_password') {
          // 邮箱密码 → add-account + auto-login-and-refresh
          addLog(`  正在添加 ${entry.email}...`, 'info');
          const saveResult = await window.ipcRenderer.invoke('add-account', {
            email: entry.email, password: entry.password, group: selectedGroup
          });
          if (saveResult.success) {
            addLog(`  账号已入库，正在自动登录获取 Token...`, 'info');
            try {
              const loginResult = await window.ipcRenderer.invoke('auto-login-and-refresh', {
                email: entry.email, password: entry.password, accountId: saveResult.account?.id
              });
              if (loginResult.success) {
                successCount++;
                addLog(`✓ ${entry.email} 导入并登录成功`, 'success');
              } else {
                successCount++;
                addLog(`⚠ ${entry.email} 已入库，但自动登录失败: ${loginResult.error || '未知'}`, 'warning');
              }
            } catch (loginErr) {
              successCount++;
              addLog(`⚠ ${entry.email} 已入库，但自动登录异常: ${loginErr.message}`, 'warning');
            }
          } else {
            // 已存在时尝试更新密码
            const errMsg = (saveResult && saveResult.error) || '';
            if (/已存在/.test(errMsg)) {
              addLog(`  ${entry.email} 已存在，尝试更新并重新登录...`, 'info');
              try {
                // 查找已有账号的 ID
                let existingAccount = (window.AccountManager.currentAccounts || []).find(a => a.email && a.email.toLowerCase() === entry.email.toLowerCase());
                if (!existingAccount) {
                  const getRes = await window.ipcRenderer.invoke('get-accounts');
                  if (getRes.success) {
                    existingAccount = (getRes.accounts || []).find(a => a.email && a.email.toLowerCase() === entry.email.toLowerCase());
                  }
                }
                // 如果找到，调用 update-account 保存新密码入库
                if (existingAccount && existingAccount.id) {
                  await window.ipcRenderer.invoke('update-account', {
                    id: existingAccount.id,
                    password: entry.password
                  });
                  addLog(`  已更新入库的密码`, 'info');
                }
              } catch (updateErr) {
                console.warn('更新已存在账号属性失败:', updateErr);
              }

              try {
                const loginResult = await window.ipcRenderer.invoke('auto-login-and-refresh', {
                  email: entry.email, password: entry.password
                });
                if (loginResult.success) {
                  successCount++;
                  addLog(`✓ ${entry.email} 更新并登录成功`, 'success');
                } else {
                  successCount++;
                  addLog(`⚠ ${entry.email} 已存在，重新登录失败: ${loginResult.error || '未知'}`, 'warning');
                }
              } catch (loginErr) {
                failCount++;
                addLog(`✗ ${entry.email} 重新登录异常: ${loginErr.message}`, 'error');
              }
            } else {
              failCount++;
              addLog(`✗ ${entry.email} 添加失败: ${errMsg}`, 'error');
            }
          }

        } else if (entry.type === 'email_only') {
          // 纯邮箱（无密码/Token），跳过但记录
          failCount++;
          addLog(`⚠ ${entry.email} 仅有邮箱，缺少密码或 Token`, 'warning');

        } else if (entry.type === 'github_account') {
          // GitHub 三段式账号 → add-account（带 totpSecret）+ auto-login-and-refresh
          addLog(`  正在添加 GitHub 账号 ${entry.email}...`, 'info');
          const saveResult = await window.ipcRenderer.invoke('add-account', {
            email: entry.email, password: entry.password, totpSecret: entry.totpSecret, group: selectedGroup
          });
          if (saveResult.success) {
            addLog(`  GitHub 账号已入库，正在通过 OAuth 获取 Token...`, 'info');
            try {
              const loginResult = await window.ipcRenderer.invoke('auto-login-and-refresh', {
                email: entry.email, password: entry.password, totpSecret: entry.totpSecret,
                accountId: saveResult.account?.id
              });
              if (loginResult.success) {
                successCount++;
                addLog(`✓ ${entry.email} GitHub 账号导入并登录成功`, 'success');
              } else {
                successCount++;
                addLog(`⚠ ${entry.email} 已入库，但 GitHub OAuth 登录失败: ${loginResult.error || '未知'}`, 'warning');
              }
            } catch (loginErr) {
              successCount++;
              addLog(`⚠ ${entry.email} 已入库，但 GitHub OAuth 异常: ${loginErr.message}`, 'warning');
            }
          } else {
            // 已存在时尝试更新密码和 totpSecret
            const errMsg = (saveResult && saveResult.error) || '';
            if (/已存在/.test(errMsg)) {
              addLog(`  ${entry.email} 已存在，尝试更新并重新登录...`, 'info');
              try {
                // 查找已有账号的 ID
                let existingAccount = (window.AccountManager.currentAccounts || []).find(a => a.email && a.email.toLowerCase() === entry.email.toLowerCase());
                if (!existingAccount) {
                  const getRes = await window.ipcRenderer.invoke('get-accounts');
                  if (getRes.success) {
                    existingAccount = (getRes.accounts || []).find(a => a.email && a.email.toLowerCase() === entry.email.toLowerCase());
                  }
                }
                // 如果找到，调用 update-account 保存新密码和 TOTP 入库
                if (existingAccount && existingAccount.id) {
                  await window.ipcRenderer.invoke('update-account', {
                    id: existingAccount.id,
                    password: entry.password,
                    totpSecret: entry.totpSecret
                  });
                  addLog(`  已更新入库的密码和 TOTP`, 'info');
                }
              } catch (updateErr) {
                console.warn('更新已存在账号属性失败:', updateErr);
              }

              try {
                const loginResult = await window.ipcRenderer.invoke('auto-login-and-refresh', {
                  email: entry.email, password: entry.password, totpSecret: entry.totpSecret
                });
                if (loginResult.success) {
                  successCount++;
                  addLog(`✓ ${entry.email} 更新并登录成功`, 'success');
                } else {
                  successCount++;
                  addLog(`⚠ ${entry.email} 已存在，重新登录失败: ${loginResult.error || '未知'}`, 'warning');
                }
              } catch (loginErr) {
                failCount++;
                addLog(`✗ ${entry.email} 重新登录异常: ${loginErr.message}`, 'error');
              }
            } else {
              failCount++;
              addLog(`✗ ${entry.email} GitHub 账号添加失败: ${errMsg}`, 'error');
            }
          }

        } else {
          failCount++;
          const preview = (entry.raw || '').length > 40 ? (entry.raw || '').substring(0, 40) + '...' : (entry.raw || '');
          addLog(`✗ 第 ${idx} 条: 无法识别格式 (${preview})`, 'error');
        }
      } catch (err) {
        failCount++;
        const preview = (entry.raw || entry.email || '').substring(0, 40);
        addLog(`✗ 第 ${idx} 条失败 (${preview}): ${err.message}`, 'error');
      }

      // 更新进度（弹窗 + 浮动条同步更新）
      bgState.done = idx;
      bgState.successCount = successCount;
      bgState.failCount = failCount;
      const progress = Math.round((idx / validEntries.length) * 100);
      bgState.currentProgress = progress;
      // 弹窗内进度（弹窗可能已关闭，做保护）
      const curBar = document.getElementById('smartImportProgressBar');
      const curText = document.getElementById('smartImportProgressText');
      if (curBar) curBar.style.width = progress + '%';
      if (curText) curText.textContent = `${idx}/${validEntries.length}`;
      // 浮动条进度
      updateFloatingBar();
    }

    // 完成
    bgState.finished = true;
    bgState.successCount = successCount;
    bgState.failCount = failCount;

    // 更新弹窗（如果还在）
    const curStatusEl = document.getElementById('smartImportStatus');
    const curCloseBtn = document.getElementById('closeSmartImportModal');
    const curBgBtn = document.getElementById('bgContinueSmartImportBtn');
    if (curStatusEl) curStatusEl.textContent = `完成：成功 ${successCount} 个，失败 ${failCount} 个`;
    if (curCloseBtn) curCloseBtn.style.display = 'block';
    if (curBgBtn) curBgBtn.style.display = 'none';
    // 更新弹窗标题图标为完成状态
    const curOverlay = document.getElementById('smartImportProgressOverlay');
    if (curOverlay) {
      const titleRow = curOverlay.querySelector('.modal-title-row');
      if (titleRow) {
        const icon = titleRow.querySelector('[data-lucide]');
        if (icon) { icon.setAttribute('data-lucide', 'check-circle'); icon.style.color = '#34c759'; }
        const title = titleRow.querySelector('.modal-title');
        if (title) title.textContent = '智能导入完成';
        if (typeof lucide !== 'undefined') lucide.createIcons();
      }
    }

    // 更新浮动条为完成状态
    updateFloatingBar();
    const floatBar = document.getElementById('smartImportFloatingBar');
    if (floatBar) {
      const spinner = floatBar.querySelector('.spinning');
      if (spinner) {
        spinner.classList.remove('spinning');
        spinner.innerHTML = '<path d="M20 6L9 17l-5-5" stroke="#34c759" stroke-width="2" fill="none"/>';
      }
    }

    if (curCloseBtn) {
      curCloseBtn.onclick = () => {
        const ov = document.getElementById('smartImportProgressOverlay');
        if (ov) ov.remove();
        const fb = document.getElementById('smartImportFloatingBar');
        if (fb) fb.remove();
        this.loadAccounts();
        if (typeof showToast === 'function') {
          showToast(`智能导入完成：成功 ${successCount} 个，失败 ${failCount} 个`, successCount > 0 ? 'success' : 'warning');
        }
      };
    }

    // 如果在后台模式且弹窗已关闭，显示 Toast 通知用户
    if (bgState.isBackground && !document.getElementById('smartImportProgressOverlay')) {
      if (typeof showToast === 'function') {
        showToast(`后台导入完成：成功 ${successCount} 个，失败 ${failCount} 个`, successCount > 0 ? 'success' : 'warning');
      }
      // 自动刷新账号列表
      this.loadAccounts();
    }
  },

  /**
   * 重新打开智能导入进度弹窗（从浮动条点击触发）
   */
  _reopenSmartImportProgress() {
    const bgState = this._smartImportBgState;
    if (!bgState) return;

    // 如果弹窗已存在，直接聚焦
    if (document.getElementById('smartImportProgressOverlay')) return;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.id = 'smartImportProgressOverlay';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modern-modal';
    dialog.style.maxWidth = '550px';

    const isFinished = bgState.finished;
    const iconName = isFinished ? 'check-circle' : 'loader-2';
    const iconColor = isFinished ? '#34c759' : '#007aff';
    const iconClass = isFinished ? '' : ' class="spinning"';
    const titleText = isFinished ? '智能导入完成' : '智能导入中';
    const pct = bgState.total > 0 ? Math.round((bgState.done / bgState.total) * 100) : 0;

    dialog.innerHTML = `
      <div class="modern-modal-header">
        <div class="modal-title-row">
          <i data-lucide="${iconName}"${iconClass} style="width: 24px; height: 24px; color: ${iconColor};"></i>
          <h3 class="modal-title">${titleText}</h3>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('smartImportProgressOverlay').remove()">
          <i data-lucide="x" style="width: 20px; height: 20px;"></i>
        </button>
      </div>
      <div class="modern-modal-body">
        <div style="margin-bottom: 16px;">
          <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
            <span style="color: var(--text-secondary, #86868b); font-size: 13px;">导入进度</span>
            <span id="smartImportProgressText" style="color: var(--text-main, #1d1d1f); font-size: 13px; font-weight: 500;">${bgState.done}/${bgState.total}</span>
          </div>
          <div style="height: 6px; background: var(--border-color, #e5e5ea); border-radius: 3px; overflow: hidden;">
            <div id="smartImportProgressBar" style="height: 100%; background: linear-gradient(90deg, ${isFinished ? '#34c759, #30d158' : '#007aff, #5ac8fa'}); width: ${pct}%; transition: width 0.3s;"></div>
          </div>
        </div>
        <div id="smartImportLogContainer" style="background: #1d1d1f; border-radius: 8px; padding: 12px; height: 220px; overflow-y: auto; font-family: 'Monaco', 'Menlo', monospace; font-size: 11px; line-height: 1.6;"></div>
      </div>
      <div class="modern-modal-footer">
        <div id="smartImportStatus" style="flex: 1; text-align: left; color: var(--text-secondary, #86868b); font-size: 13px;">${isFinished ? '完成：成功 ' + bgState.successCount + ' 个，失败 ' + bgState.failCount + ' 个' : '正在处理...'}</div>
        <button class="btn btn-secondary" id="bgContinueSmartImportBtn" ${isFinished ? 'style="display: none;"' : ''} title="关闭弹窗，导入在后台继续">
          <i data-lucide="minimize-2" style="width: 16px; height: 16px;"></i>
          后台继续
        </button>
        <button class="btn btn-secondary" id="closeSmartImportModal" ${isFinished ? '' : 'style="display: none;"'}>
          <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          关闭
        </button>
      </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    if (typeof lucide !== 'undefined') lucide.createIcons();

    // 回放日志
    const logContainer = document.getElementById('smartImportLogContainer');
    if (logContainer && bgState.logLines.length > 0) {
      const colors = { success: '#34c759', error: '#ff3b30', warning: '#ff9500', info: '#ffffff' };
      for (const line of bgState.logLines) {
        const el = document.createElement('div');
        el.style.color = colors[line.type] || colors.info;
        el.textContent = line.msg;
        logContainer.appendChild(el);
      }
      logContainer.scrollTop = logContainer.scrollHeight;
    }

    // 「后台继续」按钮
    const bgBtn = document.getElementById('bgContinueSmartImportBtn');
    if (bgBtn && !isFinished) {
      bgBtn.onclick = () => {
        overlay.remove();
      };
    }

    // 「关闭」按钮
    const closeBtn = document.getElementById('closeSmartImportModal');
    if (closeBtn && isFinished) {
      closeBtn.onclick = () => {
        overlay.remove();
        const fb = document.getElementById('smartImportFloatingBar');
        if (fb) fb.remove();
        this.loadAccounts();
        if (typeof showToast === 'function') {
          showToast(`智能导入完成：成功 ${bgState.successCount} 个，失败 ${bgState.failCount} 个`, bgState.successCount > 0 ? 'success' : 'warning');
        }
      };
    }
  },

  /**
   * 切换批量粘贴分组下拉菜单的显示/隐藏
   */
  toggleBatchPasteGroupDropdown() {
    const dropdown = document.getElementById('batchPasteGroupDropdown');
    if (dropdown) {
      const isVisible = dropdown.style.display === 'block';
      dropdown.style.display = isVisible ? 'none' : 'block';

      // 点击其他地方关闭下拉菜单
      if (!isVisible) {
        const closeHandler = (e) => {
          if (!e.target.closest('.custom-select-container')) {
            dropdown.style.display = 'none';
            document.removeEventListener('click', closeHandler);
          }
        };
        // 延迟添加事件监听器，避免立即触发
        setTimeout(() => {
          document.addEventListener('click', closeHandler);
        }, 10);
      }
    }
  },

  /**
   * 选择批量粘贴的分组
   * @param {string} groupName - 选中的分组名称
   */
  selectBatchPasteGroup(groupName) {
    // 更新隐藏的 input 值
    const hiddenInput = document.getElementById('batchPasteGroupSelect');
    if (hiddenInput) {
      hiddenInput.value = groupName;
    }

    // 更新显示的标签
    const label = document.getElementById('batchPasteGroupLabel');
    if (label) {
      label.innerHTML = `<i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>${groupName}`;
      // 刷新图标
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    }

    // 更新选中状态样式
    const options = document.querySelectorAll('#batchPasteGroupDropdown .custom-select-option');
    options.forEach(opt => {
      if (opt.dataset.value === groupName) {
        opt.classList.add('selected');
        opt.style.background = 'rgba(0, 122, 255, 0.1)';
      } else {
        opt.classList.remove('selected');
        opt.style.background = 'transparent';
      }
    });

    // 关闭下拉菜单
    const dropdown = document.getElementById('batchPasteGroupDropdown');
    if (dropdown) {
      dropdown.style.display = 'none';
    }
  },

  /**
   * 显示账号右键菜单
   */
  showAccountContextMenu(event, account) {
    // 移除已存在的菜单
    const existingMenu = document.getElementById('accountContextMenu');
    if (existingMenu) existingMenu.remove();

    // 转义账号数据用于 HTML 属性
    const accountJson = JSON.stringify(account).replace(/'/g, '&#39;').replace(/"/g, '&quot;');

    const menuHTML = `
      <div id="accountContextMenu" style="position: fixed; background: white; border: 1px solid #e5e5ea; border-radius: 6px; box-shadow: 0 2px 8px rgba(0,0,0,0.12); z-index: 10000; min-width: 140px; visibility: hidden; padding: 4px 0;">
        <div class="context-menu-item" onclick="AccountManager.contextMenuGetToken('${account.id}')" style="color: #007aff;">
          <i data-lucide="key" style="width: 13px; height: 13px;"></i>
          <span>${account.apiKey ? '刷新 Token' : '获取 Token'}</span>
        </div>
        <div class="context-menu-item" onclick="AccountManager.contextMenuEditPassword('${account.id}', '${account.email.replace(/'/g, "\\'")}')">
          <i data-lucide="edit-3" style="width: 13px; height: 13px;"></i>
          <span>修改本地密码</span>
        </div>
        <div class="context-menu-divider"></div>
        <div class="context-menu-item" onclick="AccountManager.contextMenuViewDetails('${account.id}')">
          <i data-lucide="eye" style="width: 13px; height: 13px;"></i>
          <span>查看详情</span>
        </div>
        <div class="context-menu-item" onclick="AccountManager.contextMenuOpenDevinAutoLogin('${account.id}')" style="color: #0ea5e9;">
          <i data-lucide="cloud" style="width: 13px; height: 13px;"></i>
          <span>云端使用 Devin</span>
        </div>
        ${account.refreshToken ? `
        <div class="context-menu-item" onclick="AccountManager.contextMenuRefresh('${account.id}')">
          <i data-lucide="refresh-cw" style="width: 13px; height: 13px;"></i>
          <span>刷新积分</span>
        </div>
        ` : ''}
        <div class="context-menu-divider"></div>
        <div class="context-menu-item" onclick="AccountManager.contextMenuSwitch('${account.id}')">
          <i data-lucide="repeat" style="width: 13px; height: 13px;"></i>
          <span>切换账号</span>
        </div>
        <div class="context-menu-item" onclick="AccountManager.contextMenuGetPaymentLink('${account.id}')" style="color: #34c759;">
          <i data-lucide="credit-card" style="width: 13px; height: 13px;"></i>
          <span>我要绑卡</span>
        </div>
        <div class="context-menu-item" onclick="AccountManager.contextMenuCheckProTrial('${account.id}')" style="color: #E6A23C;">
          <i data-lucide="award" style="width: 13px; height: 13px;"></i>
          <span>检查 Pro 试用资格</span>
        </div>
        <div class="context-menu-item" onclick="AccountManager.contextMenuDevinAutomation('${account.id}')" style="color: #8B5CF6;">
          <i data-lucide="zap" style="width: 13px; height: 13px;"></i>
          <span>积分破甲 200 刀（活动）</span>
        </div>
        ${(account.devinAutomation && account.devinAutomation.completed) ? `
        <div class="context-menu-item" onclick="AccountManager.contextMenuResetDevinAutomation('${account.id}')" style="color: #f59e0b;">
          <i data-lucide="rotate-ccw" style="width: 13px; height: 13px;"></i>
          <span>重置破甲标记</span>
        </div>
        ` : ''}
        <div class="context-menu-divider"></div>
        <div class="context-menu-item" style="color: #ff3b30;" onclick="AccountManager.contextMenuDelete('${account.id}', '${account.email.replace(/'/g, "\\'")}')">
          <i data-lucide="trash-2" style="width: 13px; height: 13px;"></i>
          <span>删除账号</span>
        </div>
        <div class="context-menu-item" style="color: #ff3b30;" onclick="AccountManager.contextMenuDeactivate('${account.id}', '${account.email.replace(/'/g, "\\'")}')">
          <i data-lucide="user-x" style="width: 13px; height: 13px;"></i>
          <span>注销账号</span>
        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', menuHTML);

    // 智能定位菜单
    const menu = document.getElementById('accountContextMenu');
    const menuRect = menu.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    let left = event.clientX;
    let top = event.clientY;

    // 检查右侧是否超出屏幕
    if (left + menuRect.width > viewportWidth) {
      left = viewportWidth - menuRect.width - 10; // 留10px边距
    }

    // 检查底部是否超出屏幕
    if (top + menuRect.height > viewportHeight) {
      top = viewportHeight - menuRect.height - 10; // 留10px边距
    }

    // 确保不超出左侧和顶部
    if (left < 10) left = 10;
    if (top < 10) top = 10;

    // 应用位置并显示
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
    menu.style.visibility = 'visible';

    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 点击其他地方关闭菜单
    setTimeout(() => {
      document.addEventListener('click', function closeMenu() {
        const menu = document.getElementById('accountContextMenu');
        if (menu) menu.remove();
        document.removeEventListener('click', closeMenu);
      });
    }, 100);
  },

  /**
   * 关闭右键菜单
   */
  closeContextMenu() {
    const menu = document.getElementById('accountContextMenu');
    if (menu) menu.remove();
  },

  /**
   * 显示更多操作菜单（点击图标触发）
   */
  showMoreMenu(event, accountId) {
    event.stopPropagation();
    // 通过 ID 从内存中查找完整账号对象，避免在 HTML 中嵌入大量 JSON
    const account = this.currentAccounts && this.currentAccounts.find(a => a.id === accountId);
    if (!account) {
      console.error('[showMoreMenu] 找不到账号:', accountId);
      return;
    }
    // 复用右键菜单
    this.showAccountContextMenu(event, account);
  },

  /**
   * 右键菜单 - 云端使用 Devin (自动登录)
   */
  async contextMenuOpenDevinAutoLogin(accountId) {
    this.closeContextMenu();
    const result = await window.ipcRenderer.invoke('get-accounts');
    if (result.success && result.accounts) {
      const account = result.accounts.find(acc => acc.id === accountId);
      if (account) {
        window.ipcRenderer.send('open-devin-auto-login', account);
      }
    }
  },

  /**
   * 批量云端打开：对已勾选账号依次打开「云端使用 Devin」窗口
   * open-devin-auto-login 已自动适配 邮密账号 / GitHub 账号 两种登录方式
   */
  async batchOpenDevinCloud() {
    const selectedAccounts = await this.getSelectedAccounts();
    if (!selectedAccounts || selectedAccounts.length === 0) {
      showCustomAlert('请先勾选要云端打开的账号', 'warning');
      return;
    }
    const count = selectedAccounts.length;
    const confirmFn = (typeof showCustomConfirm === 'function')
      ? showCustomConfirm
      : (msg) => Promise.resolve(window.confirm(msg));
    const confirmed = await confirmFn(
      `将依次为选中的 ${count} 个账号打开云端 Devin 窗口（每个间隔约 2 秒，避免同时开太多窗口或触发登录限流），是否继续？`,
      { type: 'info', title: '批量云端打开' }
    );
    if (!confirmed) return;

    if (typeof showToast === 'function') showToast(`正在依次打开 ${count} 个账号的云端窗口...`, 'info');
    for (let i = 0; i < selectedAccounts.length; i++) {
      window.ipcRenderer.send('open-devin-auto-login', selectedAccounts[i]);
      // 错峰：避免一次性打开过多窗口 + 并发登录触发限流
      if (i < selectedAccounts.length - 1) {
        await new Promise(r => setTimeout(r, 2000));
      }
    }
    if (typeof showToast === 'function') showToast(`已触发 ${count} 个账号的云端打开`, 'success');
  },

  /**
   * 右键菜单 - 获取Token
   */
  async contextMenuGetToken(accountId) {
    const result = await window.ipcRenderer.invoke('get-accounts');
    if (result.success && result.accounts) {
      const account = result.accounts.find(acc => acc.id === accountId);
      if (account) {
        // 创建模拟事件对象
        const mockEvent = {
          stopPropagation: () => { },
          target: {
            closest: () => ({
              getAttribute: (attr) => {
                if (attr === 'data-account') return JSON.stringify(account);
                if (attr === 'data-id') return account.id;
                return null;
              }
            })
          }
        };
        await this.getAccountToken(mockEvent);
      }
    }
    this.closeContextMenu();
  },

  /**
   * 右键菜单 - 修改本地密码
   */
  async contextMenuEditPassword(accountId, email) {
    this.closeContextMenu();

    // 使用自定义模态框替代 prompt（Electron 不支持 prompt）
    this.showPasswordEditModal(accountId, email);
  },

  /**
   * 显示修改密码的模态框
   */
  showPasswordEditModal(accountId, email) {
    // 移除已存在的模态框
    const existingModal = document.getElementById('passwordEditModal');
    if (existingModal) existingModal.remove();

    const modalHTML = `
      <div id="passwordEditModal" style="position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; z-index: 10001;">
        <div style="background: white; border-radius: 12px; padding: 24px; width: 360px; box-shadow: 0 4px 20px rgba(0,0,0,0.15);">
          <h3 style="margin: 0 0 8px 0; font-size: 16px; font-weight: 600;">修改本地密码</h3>
          <p style="margin: 0 0 8px 0; font-size: 13px; color: #666; word-break: break-all;">${email}</p>
          <p style="margin: 0 0 16px 0; font-size: 12px; color: #f59e0b;">⚠️ 仅修改本地保存的密码，不会修改远程账号密码</p>
          <input type="password" id="newPasswordInput" placeholder="请输入新密码（至少6位）" 
            style="width: 100%; padding: 10px 12px; border: 1px solid #ddd; border-radius: 8px; font-size: 14px; box-sizing: border-box; margin-bottom: 16px;">
          <div style="display: flex; gap: 12px; justify-content: flex-end;">
            <button onclick="AccountManager.closePasswordModal()" 
              style="padding: 8px 16px; border: 1px solid #ddd; background: white; border-radius: 6px; cursor: pointer; font-size: 14px;">取消</button>
            <button onclick="AccountManager.submitPasswordChange('${accountId}')" 
              style="padding: 8px 16px; border: none; background: #007aff; color: white; border-radius: 6px; cursor: pointer; font-size: 14px;">确定</button>
          </div>
        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    // 聚焦输入框
    setTimeout(() => {
      const input = document.getElementById('newPasswordInput');
      if (input) {
        input.focus();
        // 回车提交
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            this.submitPasswordChange(accountId);
          } else if (e.key === 'Escape') {
            this.closePasswordModal();
          }
        });
      }
    }, 100);
  },

  /**
   * 关闭密码修改模态框
   */
  closePasswordModal() {
    const modal = document.getElementById('passwordEditModal');
    if (modal) modal.remove();
  },

  /**
   * 提交密码修改
   */
  async submitPasswordChange(accountId) {
    const input = document.getElementById('newPasswordInput');
    const newPassword = input ? input.value : '';

    if (!newPassword || newPassword.trim().length < 6) {
      showCustomAlert('密码长度至少6位', 'error');
      return;
    }

    this.closePasswordModal();

    try {
      const result = await window.ipcRenderer.invoke('update-account-password', {
        accountId: accountId,
        newPassword: newPassword.trim()
      });

      if (result.success) {
        if (typeof showToast === 'function') {
          showToast('密码修改成功', 'success');
        } else {
          showCustomAlert('密码修改成功', 'success');
        }
        await this.loadAccounts();
      } else {
        showCustomAlert('修改失败: ' + (result.error || '未知错误'), 'error');
      }
    } catch (error) {
      console.error('修改密码失败:', error);
      showCustomAlert('修改失败: ' + error.message, 'error');
    }
  },

  /**
   * 右键菜单 - 查看详情
   */
  async contextMenuViewDetails(accountId) {
    const result = await window.ipcRenderer.invoke('get-accounts');
    if (result.success && result.accounts) {
      const account = result.accounts.find(acc => acc.id === accountId);
      if (account) {
        // 创建模拟事件对象
        const mockEvent = {
          target: {
            closest: () => ({
              getAttribute: (attr) => {
                if (attr === 'data-account') return JSON.stringify(account);
                return null;
              }
            })
          }
        };
        this.viewAccountDetails(mockEvent);
      }
    }
    this.closeContextMenu();
  },

  /**
   * 右键菜单 - 刷新积分
   */
  async contextMenuRefresh(accountId) {
    const result = await window.ipcRenderer.invoke('get-accounts');
    if (result.success && result.accounts) {
      const account = result.accounts.find(acc => acc.id === accountId);
      if (account) {
        const mockEvent = {
          target: {
            closest: () => ({
              getAttribute: (attr) => {
                if (attr === 'data-account') return JSON.stringify(account);
                return null;
              }
            })
          }
        };
        await this.refreshAccountInfo(mockEvent);
      }
    }
    this.closeContextMenu();
  },

  /**
   * 右键菜单 - 检查 Pro 试用资格（学习 chaogei v1.7.6 / v1.7.8）
   * 流程：关菜单 → 显示加载 → IPC 调 check-pro-trial-eligibility（后端自动 token 刷新+严格 fail-fast）
   *      → 根据结果显示 toast + 刷新列表（卡片自动显示橙色徽章）
   */
  async contextMenuCheckProTrial(accountId) {
    this.closeContextMenu();
    if (!accountId) return;
    let loadingShown = false;
    try {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('正在检查 Pro 试用资格...', 'info', 0);
        loadingShown = true;
      }
      const r = await window.ipcRenderer.invoke('check-pro-trial-eligibility', accountId);
      // 关闭加载提示（项目标准做法：直接移除 .center-message-overlay 节点）
      if (loadingShown) {
        const existing = document.querySelector('.center-message-overlay');
        if (existing) existing.remove();
        loadingShown = false;
      }
      if (!r || !r.success) {
        const msg = (r && r.error) || '检查失败';
        if (typeof showToast === 'function') showToast('检查失败：' + msg, 'error');
        else if (typeof showCenterMessage === 'function') showCenterMessage('检查失败：' + msg, 'error', 4000);
        return;
      }
      // 根据三态显示对应的反馈
      if (r.status === 'eligible') {
        const tip = `${r.email || ''} 有 Pro 试用资格 ✓`;
        if (typeof showToast === 'function') showToast(tip, 'success');
        else if (typeof showCenterMessage === 'function') showCenterMessage(tip, 'success', 3000);
      } else if (r.status === 'not_eligible') {
        const tip = `${r.email || ''} 没有 Pro 试用资格`;
        if (typeof showToast === 'function') showToast(tip, 'warning');
        else if (typeof showCenterMessage === 'function') showCenterMessage(tip, 'warning', 3000);
      } else {
        const tip = `检查异常：${r.error || '未知错误'}` + (r.httpStatus ? `（HTTP ${r.httpStatus}）` : '');
        if (typeof showToast === 'function') showToast(tip, 'error');
        else if (typeof showCenterMessage === 'function') showCenterMessage(tip, 'error', 4000);
      }
      // 刷新列表，让徽章/状态立即可见
      try { await this.loadAccounts(); } catch (e) { /* 忽略 */ }
    } catch (error) {
      if (loadingShown) {
        const existing = document.querySelector('.center-message-overlay');
        if (existing) existing.remove();
      }
      console.error('[Pro 试用资格] 调用失败:', error);
      const msg = error && error.message ? error.message : String(error);
      if (typeof showToast === 'function') showToast('检查异常：' + msg, 'error');
      else if (typeof showCenterMessage === 'function') showCenterMessage('检查异常：' + msg, 'error', 4000);
    }
  },

  /**
   * 批量检查 Pro 试用资格（学习 chaogei，2 并发，实时进度推送）
   * @param {string[]} accountIds - 账号 ID 数组；若不传，则使用当前页面已勾选的账号
   * @returns {Promise<void>}
   */
  async batchCheckProTrial(accountIds) {
    // 如果调用方没传，自动从已勾选的复选框收集
    if (!Array.isArray(accountIds) || accountIds.length === 0) {
      const checkboxes = document.querySelectorAll('.account-checkbox:checked');
      accountIds = Array.from(checkboxes).map(cb => cb.getAttribute('data-account-id')).filter(Boolean);
    }
    if (!accountIds || accountIds.length === 0) {
      if (typeof showToast === 'function') showToast('请先勾选要检查的账号', 'warning');
      else if (typeof showCenterMessage === 'function') showCenterMessage('请先勾选要检查的账号', 'warning', 3000);
      return;
    }
    const total = accountIds.length;
    const confirmed = (typeof showCustomConfirm === 'function')
      ? await showCustomConfirm({
        title: '批量检查 Pro 试用资格',
        message: `将对已勾选的 ${total} 个账号依次发起 Windsurf 试用资格检查（2 并发，只读不改动账号）。\n\n检查中可关闭弹窗，结果会自动写回账号。`,
        confirmText: '开始检查',
        cancelText: '取消'
      })
      : window.confirm(`将对 ${total} 个账号检查 Pro 试用资格，是否继续？`);
    if (!confirmed) return;

    // 注册进度事件监听
    const onProgress = (_event, payload) => {
      if (!payload) return;
      const { finished, total: tot, current, summary } = payload;
      const email = (current && current.email) || '...';
      const status = current && current.status;
      const tipMap = { eligible: '✓ 合格', not_eligible: '✗ 不合格', error: '⚠️ 异常' };
      const statusTip = tipMap[status] || '已处理';
      const text = `[${finished}/${tot}] ${email}：${statusTip}　合格 ${summary.eligible} / 不合格 ${summary.notEligible} / 异常 ${summary.error}`;
      if (typeof showCenterMessage === 'function') showCenterMessage(text, 'info', 0);
    };
    try {
      if (window.ipcRenderer && typeof window.ipcRenderer.on === 'function') {
        window.ipcRenderer.on('pro-trial-batch-progress', onProgress);
      }
      const r = await window.ipcRenderer.invoke('batch-check-pro-trial-eligibility', accountIds);
      // 关闭批量检查的进度提示
      const _existing1 = document.querySelector('.center-message-overlay');
      if (_existing1) _existing1.remove();
      const ok = r && r.success;
      const eligibleCount = (r && r.eligible) || 0;
      const notEligibleCount = (r && r.notEligible) || 0;
      const errorCount = (r && r.error) || 0;
      const summaryText = `批量检查完成：合格 ${eligibleCount} / 不合格 ${notEligibleCount} / 异常 ${errorCount}（共 ${total}）`;
      if (typeof showToast === 'function') {
        showToast(summaryText, ok && errorCount === 0 ? 'success' : (ok ? 'warning' : 'error'));
      } else if (typeof showCenterMessage === 'function') {
        showCenterMessage(summaryText, ok && errorCount === 0 ? 'success' : 'warning', 5000);
      }
      try { await this.loadAccounts(); } catch (e) { /* 忽略 */ }
    } catch (error) {
      const _existing2 = document.querySelector('.center-message-overlay');
      if (_existing2) _existing2.remove();
      console.error('[Pro 试用资格-批量] 调用失败:', error);
      const msg = error && error.message ? error.message : String(error);
      if (typeof showToast === 'function') showToast('批量检查异常：' + msg, 'error');
      else if (typeof showCenterMessage === 'function') showCenterMessage('批量检查异常：' + msg, 'error', 4000);
    } finally {
      // 解绑进度事件，避免泄露
      try {
        if (window.ipcRenderer && typeof window.ipcRenderer.removeListener === 'function') {
          window.ipcRenderer.removeListener('pro-trial-batch-progress', onProgress);
        }
      } catch (e) { /* 忽略 */ }
    }
  },

  /**
   * 右键菜单 - 切换账号
   * 容错机制：优先使用全局函数，若不可用则直接通过IPC调用
   */
  async contextMenuSwitch(accountId) {
    this.closeContextMenu();

    // 方式1：尝试使用全局函数
    if (typeof window.switchToAccount === 'function') {
      await window.switchToAccount(accountId);
      return;
    }

    // 方式2：全局函数不可用，直接通过IPC调用切换（容错）
    console.warn('switchToAccount 全局函数不可用，使用IPC直接调用');

    try {
      // 先获取账号信息
      const accountsResult = await window.ipcRenderer.invoke('get-accounts');
      if (!accountsResult.success || !accountsResult.accounts) {
        if (typeof showCustomAlert === 'function') {
          showCustomAlert('获取账号列表失败', 'error');
        }
        return;
      }

      const account = accountsResult.accounts.find(acc => acc.id === accountId);
      if (!account) {
        if (typeof showCustomAlert === 'function') {
          showCustomAlert('账号不存在', 'error');
        }
        return;
      }

      // 显示进度提示
      if (typeof showCenterMessage === 'function') {
        showCenterMessage(`正在切换到 ${account.email}...`, 'info', 0);
      }

      // 直接调用IPC进行切换
      const result = await window.ipcRenderer.invoke('switch-account', account);

      // 移除进度提示
      const overlay = document.querySelector('.center-message-overlay');
      if (overlay) overlay.remove();

      if (result.success) {
        if (typeof showCenterMessage === 'function') {
          showCenterMessage('切换成功！已启动 Windsurf', 'success', 3000);
        }
      } else {
        if (typeof showCustomAlert === 'function') {
          showCustomAlert('切换失败: ' + (result.error || '未知错误'), 'error');
        }
      }
    } catch (error) {
      console.error('切换账号失败:', error);
      const overlay = document.querySelector('.center-message-overlay');
      if (overlay) overlay.remove();

      if (typeof showCustomAlert === 'function') {
        showCustomAlert('切换失败: ' + error.message, 'error');
      }
    }
  },

  /**
   * 右键菜单 - 导出账号
   */
  async contextMenuExport(accountId) {
    const result = await window.ipcRenderer.invoke('get-accounts');
    if (result.success && result.accounts) {
      const account = result.accounts.find(acc => acc.id === accountId);
      if (account) {
        const mockEvent = {
          target: {
            closest: () => ({
              getAttribute: (attr) => {
                if (attr === 'data-account') return JSON.stringify(account);
                return null;
              }
            })
          }
        };
        await this.exportSingleAccount(mockEvent);
      }
    }
    this.closeContextMenu();
  },

  /**
   * 编辑账号备注 - 内联编辑
   */
  editNote(accountId, event) {
    event.stopPropagation();

    const cell = event.currentTarget;
    const noteText = cell.querySelector('.note-text');
    const currentNote = noteText ? noteText.textContent : '';
    const displayNote = currentNote === '-' ? '' : currentNote;

    // 隐藏文本，显示输入框
    cell.innerHTML = `
      <input type="text" class="note-input" value="${displayNote}" placeholder="输入备注" 
        onblur="AccountManager.saveNoteInline('${accountId}', this)"
        onkeydown="AccountManager.handleNoteKeydown(event, '${accountId}', this)">
    `;

    const input = cell.querySelector('.note-input');
    if (input) {
      input.focus();
      input.select();
    }
  },

  /**
   * 处理备注输入框键盘事件
   */
  handleNoteKeydown(event, accountId, input) {
    if (event.key === 'Enter') {
      input.blur(); // 触发保存
    } else if (event.key === 'Escape') {
      // 取消编辑，刷新列表恢复原状
      this.loadAccounts();
    }
  },

  /**
   * 保存账号备注 - 内联保存
   */
  async saveNoteInline(accountId, input) {
    const note = input.value.trim();
    const cell = input.parentElement;

    // 先显示保存中状态
    cell.innerHTML = `<span class="note-text" style="color: #86868b;">保存中...</span>`;

    const result = await window.ipcRenderer.invoke('update-account-note', accountId, note);

    if (result.success) {
      // 更新显示
      cell.innerHTML = `<span class="note-text">${note || '-'}</span>`;
    } else {
      // 失败时刷新列表
      showCustomAlert('保存失败: ' + result.error, 'error');
      await this.loadAccounts();
    }
  },

  /**
   * 右键菜单 - 删除账号
   */
  async contextMenuDelete(accountId, email) {
    this.closeContextMenu();

    const confirmed = await showCustomConfirm({
      title: '删除账号',
      message: `确定要删除账号 ${email} 吗？`,
      subMessage: '此操作无法撤销！',
      confirmText: '删除',
      type: 'danger'
    });

    if (confirmed) {
      const result = await window.ipcRenderer.invoke('delete-account', accountId);
      if (result.success) {
        if (typeof showToast === 'function') {
          showToast('删除成功！', 'success');
        }
        await this.loadAccounts();
      } else {
        showCustomAlert('删除失败: ' + result.error, 'error');
      }
    }
  },

  /**
   * 右键菜单 - 注销账号（调用 DeleteUser API 删除远程账号）
   * 危险操作：会永久删除 Windsurf 云端账号！
   */
  async contextMenuDeactivate(accountId, email) {
    this.closeContextMenu();

    // 显示严重警告确认弹窗
    const confirmed = await showCustomConfirm({
      title: '⚠️ 危险操作：注销账号',
      message: `确定要注销账号 ${email} 吗？`,
      subMessage: '此操作会永久删除 Windsurf 云端账号，无法恢复！\n\n注销后该账号将无法再登录 Windsurf。',
      confirmText: '确认注销',
      type: 'danger'
    });

    if (!confirmed) {
      return;
    }

    // 二次确认
    const doubleConfirmed = await showCustomConfirm({
      title: '再次确认',
      message: `真的要注销 ${email} 吗？`,
      subMessage: '这是最后一次确认机会！',
      confirmText: '是的，注销它',
      type: 'danger'
    });

    if (!doubleConfirmed) {
      return;
    }

    // 显示处理中提示
    if (typeof showCenterMessage === 'function') {
      showCenterMessage('正在注销账号...', 'info', 0);
    }

    try {
      const result = await window.ipcRenderer.invoke('delete-windsurf-user', accountId);

      // 移除处理中提示
      removeCenterOverlay();

      if (result.success) {
        if (typeof showToast === 'function') {
          showToast('账号已成功注销！', 'success');
        } else {
          showCustomAlert('账号已成功注销！', 'success');
        }

        // 询问是否同时从本地删除
        const deleteLocal = await showCustomConfirm({
          title: '删除本地记录',
          message: '账号已从 Windsurf 注销，是否同时从本地删除该账号记录？',
          confirmText: '删除本地记录',
          cancelText: '保留记录',
          type: 'warning'
        });

        if (deleteLocal) {
          await window.ipcRenderer.invoke('delete-account', accountId);
          await this.loadAccounts();
        }
      } else {
        showCustomAlert('注销失败: ' + (result.error || '未知错误'), 'error');
      }
    } catch (error) {
      // 移除处理中提示
      removeCenterOverlay();

      console.error('注销账号失败:', error);
      showCustomAlert('注销失败: ' + error.message, 'error');
    }
  },

  /**
   * 显示路径设置弹窗（合并 Windsurf 路径和浏览器路径）
   */
  async showPathSettingsModal() {
    // 移除已存在的弹窗
    const existingModal = document.getElementById('pathSettingsModal');
    if (existingModal) existingModal.remove();

    // 加载当前配置
    let windsurfPath = '';
    let browserPath = '';
    try {
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      if (configResult.success && configResult.config) {
        windsurfPath = configResult.config.customWindsurfPath || '';
        browserPath = configResult.config.customBrowserPath || '';
      }
    } catch (error) {
      console.error('加载配置失败:', error);
    }

    const modalHTML = `
      <div id="pathSettingsModal" class="modal-overlay" style="display: flex; z-index: 10001;">
        <div class="modal-dialog modern-modal" style="max-width: 650px; width: 90%;" onclick="event.stopPropagation()">
          <div class="modern-modal-header">
            <div class="modal-title-row">
              <i data-lucide="folder-cog" style="width: 24px; height: 24px; color: #8DA399;"></i>
              <h3 class="modal-title">路径设置</h3>
            </div>
            <button class="modal-close-btn" onclick="AccountManager.closePathSettingsModal()" title="关闭">
              <i data-lucide="x" style="width: 20px; height: 20px;"></i>
            </button>
          </div>
          
          <div class="modern-modal-body">
            <!-- Windsurf 路径 -->
            <div class="form-group" style="margin-bottom: 20px;">
              <label style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 14px; font-weight: 600; color: var(--text-main);">
                <i data-lucide="folder-open" style="width: 18px; height: 18px; color: #8DA399;"></i>
                Windsurf 路径
              </label>
              <div style="display: flex; gap: 8px;">
                <input type="text" id="windsurfPathInput" value="${escapeHtml(windsurfPath)}" 
                  placeholder="请选择 Windsurf.exe 文件路径" 
                  readonly
                  style="flex: 1; padding: 10px 12px; border: 1px solid var(--border-color, #ddd); border-radius: var(--radius-md, 16px); font-size: 13px; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); backdrop-filter: blur(8px);">
                <button class="btn btn-secondary" onclick="AccountManager.selectWindsurfPath()" 
                  style="padding: 10px 16px; border-radius: var(--radius-md, 16px); white-space: nowrap;">
                  <i data-lucide="folder-open" style="width: 14px; height: 14px;"></i>
                  选择
                </button>
                <button class="btn btn-ghost" onclick="AccountManager.clearWindsurfPathInput()" 
                  style="padding: 10px 12px; border-radius: var(--radius-md, 16px);" title="清除">
                  <i data-lucide="x" style="width: 14px; height: 14px;"></i>
                </button>
              </div>
              <div class="form-tip" style="margin-top: 6px; font-size: 12px; color: #86868b;">
                <i data-lucide="info" style="width: 12px; height: 12px;"></i>
                <span>切换账号时使用，如果自动检测失败可手动指定</span>
              </div>
            </div>
            
            <!-- 浏览器路径 -->
            <div class="form-group" style="margin-bottom: 16px;">
              <label style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px; font-size: 14px; font-weight: 600; color: var(--text-main);">
                <i data-lucide="chrome" style="width: 18px; height: 18px; color: #4285f4;"></i>
                Chrome 浏览器路径
              </label>
              <div style="display: flex; gap: 8px;">
                <input type="text" id="browserPathInput" value="${escapeHtml(browserPath)}" 
                  placeholder="请选择 Chrome.exe 文件路径" 
                  readonly
                  style="flex: 1; padding: 10px 12px; border: 1px solid var(--border-color, #ddd); border-radius: var(--radius-md, 16px); font-size: 13px; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); backdrop-filter: blur(8px);">
                <button class="btn btn-secondary" onclick="AccountManager.selectBrowserPath()" 
                  style="padding: 10px 16px; border-radius: var(--radius-md, 16px); white-space: nowrap;">
                  <i data-lucide="folder-open" style="width: 14px; height: 14px;"></i>
                  选择
                </button>
                <button class="btn btn-ghost" onclick="AccountManager.clearBrowserPathInput()" 
                  style="padding: 10px 12px; border-radius: var(--radius-md, 16px);" title="清除">
                  <i data-lucide="x" style="width: 14px; height: 14px;"></i>
                </button>
              </div>
              <div class="form-tip" style="margin-top: 6px; font-size: 12px; color: #86868b;">
                <i data-lucide="info" style="width: 12px; height: 12px;"></i>
                <span>批量注册时使用，如果自动检测失败可手动指定</span>
              </div>
            </div>
            
            <!-- 常见路径提示 -->
            <div style="background: #f0f9ff; padding: 12px; border-radius: 8px; border-left: 4px solid #0ea5e9;">
              <div style="font-size: 13px; color: #0369a1; font-weight: 500; margin-bottom: 6px;">💡 常见安装路径</div>
              <div style="font-size: 12px; color: #475569; line-height: 1.6;">
                <div><strong>Chrome:</strong> C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe</div>
                <div><strong>Windsurf:</strong> C:\\Users\\用户名\\AppData\\Local\\Programs\\windsurf\\Windsurf.exe</div>
              </div>
            </div>
          </div>
          
          <div class="modern-modal-footer">
            <button class="btn btn-secondary" onclick="AccountManager.closePathSettingsModal()" style="border-radius: var(--radius-md, 16px);">
              取消
            </button>
            <button class="btn btn-primary" onclick="AccountManager.savePathSettings()" style="border-radius: var(--radius-md, 16px);">
              <i data-lucide="check" style="width: 16px; height: 16px;"></i>
              保存
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    // 初始化图标（仅扫描新弹窗）
    const modal = document.getElementById('pathSettingsModal');
    initIcons(modal);
    modal.onclick = (e) => {
      if (e.target === modal) {
        this.closePathSettingsModal();
      }
    };
  },

  /**
   * 关闭路径设置弹窗
   */
  closePathSettingsModal() {
    const modal = document.getElementById('pathSettingsModal');
    if (modal) modal.remove();
  },

  /**
   * 清除 Windsurf 路径输入框
   */
  clearWindsurfPathInput() {
    const input = document.getElementById('windsurfPathInput');
    if (input) input.value = '';
  },

  /**
   * 清除浏览器路径输入框
   */
  clearBrowserPathInput() {
    const input = document.getElementById('browserPathInput');
    if (input) input.value = '';
  },

  /**
   * 保存路径设置（合并保存 Windsurf 和浏览器路径）
   */
  async savePathSettings() {
    const windsurfInput = document.getElementById('windsurfPathInput');
    const browserInput = document.getElementById('browserPathInput');

    const windsurfPath = windsurfInput ? windsurfInput.value.trim() : '';
    const browserPath = browserInput ? browserInput.value.trim() : '';

    try {
      // 验证路径（如果有填写的话）
      if (windsurfPath) {
        const checkResult = await window.ipcRenderer.invoke('check-windsurf-path', windsurfPath);
        if (!checkResult.success) {
          showCustomAlert('Windsurf 路径验证失败: ' + (checkResult.error || '文件不存在'), 'error');
          return;
        }
      }

      if (browserPath) {
        const checkResult = await window.ipcRenderer.invoke('check-browser-path', browserPath);
        if (!checkResult.success) {
          showCustomAlert('浏览器路径验证失败: ' + (checkResult.error || '文件不存在'), 'error');
          return;
        }
      }

      // 加载当前配置
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      const config = configResult.success ? configResult.config : {};

      // 更新配置
      if (windsurfPath) {
        config.customWindsurfPath = windsurfPath;
      } else {
        delete config.customWindsurfPath;
      }

      if (browserPath) {
        config.customBrowserPath = browserPath;
      } else {
        delete config.customBrowserPath;
      }

      // 保存配置
      const saveResult = await window.ipcRenderer.invoke('save-windsurf-config', config);
      if (saveResult.success) {
        if (typeof showToast === 'function') {
          showToast('路径设置已保存', 'success');
        }
        this.closePathSettingsModal();
      } else {
        showCustomAlert('保存失败: ' + (saveResult.error || '未知错误'), 'error');
      }
    } catch (error) {
      console.error('保存路径设置失败:', error);
      showCustomAlert('保存失败: ' + error.message, 'error');
    }
  },

  /**
   * 右键菜单 - 自定义 Windsurf 路径
   */
  async contextMenuSetWindsurfPath() {
    this.closeContextMenu();
    await this.showWindsurfPathModal();
  },

  /**
   * 显示自定义 Windsurf 路径弹窗
   */
  async showWindsurfPathModal() {
    // 移除已存在的弹窗
    const existingModal = document.getElementById('windsurfPathModal');
    if (existingModal) existingModal.remove();

    // 加载当前配置
    let currentPath = '';
    try {
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      if (configResult.success && configResult.config && configResult.config.customWindsurfPath) {
        currentPath = configResult.config.customWindsurfPath;
      }
    } catch (error) {
      console.error('加载配置失败:', error);
    }

    const modalHTML = `
      <div id="windsurfPathModal" class="modal-overlay" style="display: flex; z-index: 10001;">
        <div class="modal-dialog modern-modal" style="max-width: 600px; width: 90%;" onclick="event.stopPropagation()">
          <div class="modern-modal-header">
            <div class="modal-title-row">
              <i data-lucide="folder-open" style="width: 24px; height: 24px; color: #8DA399;"></i>
              <h3 class="modal-title">自定义 Windsurf 路径</h3>
            </div>
            <button class="modal-close-btn" onclick="AccountManager.closeWindsurfPathModal()" title="关闭">
              <i data-lucide="x" style="width: 20px; height: 20px;"></i>
            </button>
          </div>
          
          <div class="modern-modal-body">
            <div class="form-group" style="margin-bottom: 16px;">
              <label style="display: block; margin-bottom: 8px; font-size: 14px; font-weight: 500; color: var(--text-main);">当前路径</label>
              <div style="display: flex; gap: 8px;">
                <input type="text" id="windsurfPathInput" value="${escapeHtml(currentPath)}" 
                  placeholder="请选择 Windsurf.exe 文件路径" 
                  readonly
                  style="flex: 1; padding: 10px 12px; border: 1px solid var(--border-color, #ddd); border-radius: var(--radius-md, 16px); font-size: 13px; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); backdrop-filter: blur(8px);">
                <button class="btn btn-primary" onclick="AccountManager.selectWindsurfPath()" 
                  style="padding: 10px 20px; border-radius: var(--radius-md, 16px); white-space: nowrap;">
                  <i data-lucide="folder-open" style="width: 16px; height: 16px;"></i>
                  选择文件
                </button>
              </div>
              <div class="form-tip" style="margin-top: 8px; font-size: 12px; color: #86868b;">
                <i data-lucide="info" style="width: 14px; height: 14px;"></i>
                <span>如果切换账号时找不到 Windsurf 路径，可以在此手动指定 Windsurf.exe 的完整路径</span>
              </div>
            </div>
            
            ${currentPath ? `
            <div style="background: #f5f5f7; padding: 12px; border-radius: 8px; margin-bottom: 16px;">
              <div style="font-size: 13px; color: #86868b; margin-bottom: 4px;">已保存的路径</div>
              <div style="font-size: 13px; color: #1d1d1f; word-break: break-all;">${escapeHtml(currentPath)}</div>
            </div>
            ` : ''}
          </div>
          
          <div class="modern-modal-footer">
            <button class="btn btn-secondary" onclick="AccountManager.clearWindsurfPath()" style="border-radius: var(--radius-md, 16px);">
              <i data-lucide="x" style="width: 16px; height: 16px;"></i>
              清除路径
            </button>
            <button class="btn btn-primary" onclick="AccountManager.saveWindsurfPath()" style="border-radius: var(--radius-md, 16px);">
              <i data-lucide="check" style="width: 16px; height: 16px;"></i>
              保存
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    // 初始化图标（仅扫描新弹窗）
    const modal = document.getElementById('windsurfPathModal');
    initIcons(modal);
    modal.onclick = (e) => {
      if (e.target === modal) {
        this.closeWindsurfPathModal();
      }
    };
  },

  /**
   * 关闭 Windsurf 路径弹窗
   */
  closeWindsurfPathModal() {
    const modal = document.getElementById('windsurfPathModal');
    if (modal) modal.remove();
  },

  /**
   * 选择 Windsurf 路径
   */
  async selectWindsurfPath() {
    try {
      const result = await window.ipcRenderer.invoke('select-windsurf-path');
      if (result.success && result.path) {
        const input = document.getElementById('windsurfPathInput');
        if (input) {
          input.value = result.path;
        }
        if (typeof showToast === 'function') {
          showToast('路径已选择', 'success');
        }
      } else if (result.canceled) {
        // 用户取消了选择，不显示错误
      } else {
        showCustomAlert('选择路径失败: ' + (result.error || result.message || '未知错误'), 'error');
      }
    } catch (error) {
      console.error('选择路径失败:', error);
      showCustomAlert('选择路径失败: ' + error.message, 'error');
    }
  },

  /**
   * 保存 Windsurf 路径
   */
  async saveWindsurfPath() {
    const input = document.getElementById('windsurfPathInput');
    if (!input) return;

    const path = input.value.trim();

    if (!path) {
      showCustomAlert('请先选择 Windsurf 路径', 'warning');
      return;
    }

    try {
      // 验证路径是否存在
      const checkResult = await window.ipcRenderer.invoke('check-windsurf-path', path);
      if (!checkResult.success) {
        showCustomAlert('路径验证失败: ' + (checkResult.error || '文件不存在或不是有效的 Windsurf 可执行文件'), 'error');
        return;
      }

      // 加载当前配置
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      const config = configResult.success ? configResult.config : {};

      // 更新配置
      config.customWindsurfPath = path;

      // 保存配置
      const saveResult = await window.ipcRenderer.invoke('save-windsurf-config', config);
      if (saveResult.success) {
        if (typeof showToast === 'function') {
          showToast('路径已保存', 'success');
        }
        this.closeWindsurfPathModal();
      } else {
        showCustomAlert('保存失败: ' + (saveResult.error || '未知错误'), 'error');
      }
    } catch (error) {
      console.error('保存路径失败:', error);
      showCustomAlert('保存路径失败: ' + error.message, 'error');
    }
  },

  /**
   * 清除 Windsurf 路径
   */
  async clearWindsurfPath() {
    const confirmed = await showCustomConfirm({
      title: '清除路径',
      message: '确定要清除自定义的 Windsurf 路径吗？',
      subMessage: '清除后将使用自动检测的路径',
      confirmText: '清除',
      type: 'warning'
    });

    if (!confirmed) return;

    try {
      // 加载当前配置
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      const config = configResult.success ? configResult.config : {};

      // 清除路径
      delete config.customWindsurfPath;

      // 保存配置
      const saveResult = await window.ipcRenderer.invoke('save-windsurf-config', config);
      if (saveResult.success) {
        if (typeof showToast === 'function') {
          showToast('路径已清除', 'success');
        }
        // 更新输入框
        const input = document.getElementById('windsurfPathInput');
        if (input) {
          input.value = '';
        }
      } else {
        showCustomAlert('清除失败: ' + (saveResult.error || '未知错误'), 'error');
      }
    } catch (error) {
      console.error('清除路径失败:', error);
      showCustomAlert('清除路径失败: ' + error.message, 'error');
    }
  },

  /**
   * 右键菜单 - 自定义浏览器路径（用于批量自动注册）
   */
  async contextMenuSetBrowserPath() {
    this.closeContextMenu();
    await this.showBrowserPathModal();
  },

  /**
   * 显示自定义浏览器路径弹窗
   */
  async showBrowserPathModal() {
    // 移除已存在的弹窗
    const existingModal = document.getElementById('browserPathModal');
    if (existingModal) existingModal.remove();

    // 加载当前配置
    let currentPath = '';
    try {
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      if (configResult.success && configResult.config && configResult.config.customBrowserPath) {
        currentPath = configResult.config.customBrowserPath;
      }
    } catch (error) {
      console.error('加载配置失败:', error);
    }

    const modalHTML = `
      <div id="browserPathModal" class="modal-overlay" style="display: flex; z-index: 10001;">
        <div class="modal-dialog modern-modal" style="max-width: 600px; width: 90%;" onclick="event.stopPropagation()">
          <div class="modern-modal-header">
            <div class="modal-title-row">
              <i data-lucide="chrome" style="width: 24px; height: 24px; color: #4285f4;"></i>
              <h3 class="modal-title">自定义浏览器路径</h3>
            </div>
            <button class="modal-close-btn" onclick="AccountManager.closeBrowserPathModal()" title="关闭">
              <i data-lucide="x" style="width: 20px; height: 20px;"></i>
            </button>
          </div>
          
          <div class="modern-modal-body">
            <div class="form-group" style="margin-bottom: 16px;">
              <label style="display: block; margin-bottom: 8px; font-size: 14px; font-weight: 500; color: var(--text-main);">当前路径</label>
              <div style="display: flex; gap: 8px;">
                <input type="text" id="browserPathInput" value="${escapeHtml(currentPath)}" 
                  placeholder="请选择 Chrome 浏览器可执行文件路径" 
                  readonly
                  style="flex: 1; padding: 10px 12px; border: 1px solid var(--border-color, #ddd); border-radius: var(--radius-md, 16px); font-size: 13px; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); backdrop-filter: blur(8px);">
                <button class="btn btn-primary" onclick="AccountManager.selectBrowserPath()" 
                  style="padding: 10px 20px; border-radius: var(--radius-md, 16px); white-space: nowrap;">
                  <i data-lucide="folder-open" style="width: 16px; height: 16px;"></i>
                  选择文件
                </button>
              </div>
              <div class="form-tip" style="margin-top: 8px; font-size: 12px; color: #86868b;">
                <i data-lucide="info" style="width: 14px; height: 14px;"></i>
                <span>如果批量自动注册时找不到 Chrome 浏览器，可以在此手动指定 Chrome.exe 的完整路径</span>
              </div>
            </div>
            
            ${currentPath ? `
            <div style="background: #f5f5f7; padding: 12px; border-radius: 8px; margin-bottom: 16px;">
              <div style="font-size: 13px; color: #86868b; margin-bottom: 4px;">已保存的路径</div>
              <div style="font-size: 13px; color: #1d1d1f; word-break: break-all;">${escapeHtml(currentPath)}</div>
            </div>
            ` : ''}
            
            <div style="background: #e3f2fd; padding: 12px; border-radius: 8px; border-left: 4px solid #2196f3;">
              <div style="font-size: 13px; color: #1976d2; font-weight: 500; margin-bottom: 8px;">💡 常见 Chrome 安装路径</div>
              <div style="font-size: 12px; color: #424242; line-height: 1.8;">
                <div>• C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe</div>
                <div>• C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe</div>
                <div>• %LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe</div>
              </div>
            </div>
          </div>
          
          <div class="modern-modal-footer">
            <button class="btn btn-secondary" onclick="AccountManager.clearBrowserPath()" style="border-radius: var(--radius-md, 16px);">
              <i data-lucide="x" style="width: 16px; height: 16px;"></i>
              清除路径
            </button>
            <button class="btn btn-primary" onclick="AccountManager.saveBrowserPath()" style="border-radius: var(--radius-md, 16px);">
              <i data-lucide="check" style="width: 16px; height: 16px;"></i>
              保存
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    // 初始化图标（仅扫描新弹窗）
    const modal = document.getElementById('browserPathModal');
    initIcons(modal);
    modal.onclick = (e) => {
      if (e.target === modal) {
        this.closeBrowserPathModal();
      }
    };
  },

  /**
   * 关闭浏览器路径弹窗
   */
  closeBrowserPathModal() {
    const modal = document.getElementById('browserPathModal');
    if (modal) modal.remove();
  },

  /**
   * 选择浏览器路径
   */
  async selectBrowserPath() {
    try {
      const result = await window.ipcRenderer.invoke('select-browser-path');
      if (result.success && result.path) {
        const input = document.getElementById('browserPathInput');
        if (input) {
          input.value = result.path;
        }
        if (typeof showToast === 'function') {
          showToast('路径已选择', 'success');
        }
      } else if (result.canceled) {
        // 用户取消了选择，不显示错误
      } else {
        showCustomAlert('选择路径失败: ' + (result.error || result.message || '未知错误'), 'error');
      }
    } catch (error) {
      console.error('选择路径失败:', error);
      showCustomAlert('选择路径失败: ' + error.message, 'error');
    }
  },

  /**
   * 保存浏览器路径
   */
  async saveBrowserPath() {
    const input = document.getElementById('browserPathInput');
    if (!input) return;

    const browserPath = input.value.trim();

    if (!browserPath) {
      showCustomAlert('请先选择浏览器路径', 'warning');
      return;
    }

    try {
      // 验证路径是否存在
      const checkResult = await window.ipcRenderer.invoke('check-browser-path', browserPath);
      if (!checkResult.success) {
        showCustomAlert('路径验证失败: ' + (checkResult.error || '文件不存在或不是有效的 Chrome 浏览器可执行文件'), 'error');
        return;
      }

      // 加载当前配置
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      const config = configResult.success ? configResult.config : {};

      // 更新配置
      config.customBrowserPath = browserPath;

      // 保存配置
      const saveResult = await window.ipcRenderer.invoke('save-windsurf-config', config);
      if (saveResult.success) {
        if (typeof showToast === 'function') {
          showToast('浏览器路径已保存', 'success');
        }
        this.closeBrowserPathModal();
      } else {
        showCustomAlert('保存失败: ' + (saveResult.error || '未知错误'), 'error');
      }
    } catch (error) {
      console.error('保存路径失败:', error);
      showCustomAlert('保存路径失败: ' + error.message, 'error');
    }
  },

  /**
   * 清除浏览器路径
   */
  async clearBrowserPath() {
    const confirmed = await showCustomConfirm({
      title: '清除路径',
      message: '确定要清除自定义的浏览器路径吗？',
      subMessage: '清除后将使用自动检测的浏览器路径',
      confirmText: '清除',
      type: 'warning'
    });

    if (!confirmed) return;

    try {
      // 加载当前配置
      const configResult = await window.ipcRenderer.invoke('load-windsurf-config');
      const config = configResult.success ? configResult.config : {};

      // 清除路径
      delete config.customBrowserPath;

      // 保存配置
      const saveResult = await window.ipcRenderer.invoke('save-windsurf-config', config);
      if (saveResult.success) {
        if (typeof showToast === 'function') {
          showToast('浏览器路径已清除', 'success');
        }
        // 更新输入框
        const input = document.getElementById('browserPathInput');
        if (input) {
          input.value = '';
        }
      } else {
        showCustomAlert('清除失败: ' + (saveResult.error || '未知错误'), 'error');
      }
    } catch (error) {
      console.error('清除路径失败:', error);
      showCustomAlert('清除路径失败: ' + error.message, 'error');
    }
  },

  /**
   * 显示绑卡链接弹窗
   */
  showPaymentLinkModal(paymentLink) {
    // 移除已存在的弹窗
    const existingModal = document.getElementById('paymentLinkModal');
    if (existingModal) existingModal.remove();

    const modalHTML = `
      <div id="paymentLinkModal" class="modal-overlay" style="display: flex;">
        <div class="modal-dialog modern-modal" style="max-width: 500px; width: 90%;" onclick="event.stopPropagation()">
          <div class="modern-modal-header">
            <div class="modal-title-row">
              <i data-lucide="credit-card" style="width: 24px; height: 24px; color: #34c759;"></i>
              <h3 class="modal-title">绑卡链接</h3>
            </div>
            <button class="modal-close-btn" onclick="AccountManager.closePaymentLinkModal()" title="关闭">
              <i data-lucide="x" style="width: 20px; height: 20px;"></i>
            </button>
          </div>
          
          <div class="modern-modal-body">
            <div class="form-group">
              <label>支付链接</label>
              <div style="display: flex; gap: 8px;">
                <input type="text" id="paymentLinkInput" value="${escapeHtml(paymentLink)}" readonly 
                  style="flex: 1; font-size: 12px; background: #f5f5f7; cursor: text;">
                <button class="btn btn-secondary" onclick="AccountManager.copyPaymentLink()" title="复制">
                  <i data-lucide="copy" style="width: 16px; height: 16px;"></i>
                </button>
              </div>
            </div>
          </div>
          
          <div class="modern-modal-footer">
            <button class="btn btn-secondary" onclick="AccountManager.closePaymentLinkModal()">
              关闭
            </button>
            <button class="btn btn-primary" onclick="AccountManager.openPaymentLink('${escapeHtml(paymentLink)}')">
              <i data-lucide="external-link" style="width: 16px; height: 16px;"></i>
              打开链接
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    // 初始化图标（仅扫描新弹窗）
    const payModal = document.getElementById('paymentLinkModal');
    initIcons(payModal);

    // ESC 关闭
    const escHandler = (e) => {
      if (e.key === 'Escape') {
        this.closePaymentLinkModal();
        document.removeEventListener('keydown', escHandler);
      }
    };
    document.addEventListener('keydown', escHandler);
  },

  /**
   * 关闭绑卡链接弹窗
   */
  closePaymentLinkModal() {
    const modal = document.getElementById('paymentLinkModal');
    if (modal) modal.remove();
  },

  /**
   * 复制绑卡链接
   */
  async copyPaymentLink() {
    const input = document.getElementById('paymentLinkInput');
    if (input) {
      await this.copyToClipboard(input.value);
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('链接已复制', 'success');
      }
    }
  },

  /**
   * 打开绑卡链接
   */
  openPaymentLink(url) {
    window.ipcRenderer.invoke('open-external-url', url);
    this.closePaymentLinkModal();
  },

  /**
   * 右键菜单 - 积分破甲 200 刀（活动）
   */
  async contextMenuDevinAutomation(accountId) {
    this.closeContextMenu();
    if (typeof DevinAutomation !== 'undefined') {
      await DevinAutomation.runSingle(accountId);
    } else {
      showCustomAlert('DevinAutomation 模块未加载', 'error');
    }
  },

  /**
   * 右键菜单 - 重置破甲标记
   */
  async contextMenuResetDevinAutomation(accountId) {
    this.closeContextMenu();
    if (!accountId) return;

    const confirmed = (typeof showCustomConfirm === 'function')
      ? await showCustomConfirm({
          title: '重置破甲标记',
          message: '将清除本地该账号的“已破甲”标记。这允许您对该账号重新执行破甲流程。\n\n是否继续？',
          confirmText: '确定重置',
          cancelText: '取消',
          type: 'warning'
        })
      : window.confirm('是否重置该账号的破甲标记？');

    if (!confirmed) return;

    try {
      const updateResult = await window.ipcRenderer.invoke('update-account', {
        id: accountId,
        devinAutomation: null, // 清空破甲标记
        overageBalanceMicros: 0 // 重置余额记录，允许再次发起破甲
      });

      if (updateResult && updateResult.success !== false) {
        if (typeof showToast === 'function') {
          showToast('已成功重置该账号的破甲标记！', 'success');
        } else {
          showCustomAlert('已成功重置该账号的破甲标记！', 'success');
        }
        await this.loadAccounts();
      } else {
        showCustomAlert('重置标记失败：' + (updateResult?.error || '未知原因'), 'error');
      }
    } catch (err) {
      console.error('[重置破甲标记] 失败:', err);
      showCustomAlert('重置标记异常: ' + (err.message || err), 'error');
    }
  },

  /**
   * 批量积分破甲 200 刀（活动）
   */
  async batchDevinAutomation() {
    if (typeof DevinAutomation === 'undefined') {
      showCustomAlert('DevinAutomation 模块未加载', 'error');
      return;
    }

    const selectedAccounts = await this.getSelectedAccounts();
    if (selectedAccounts.length === 0) {
      showCustomAlert('请先勾选要执行的账号', 'warning');
      return;
    }

    // 本地短路：只有真正到账（有额度）的账号才跳过
    // source='success' + afterOverageMicros>0 或 source='has_balance' 才是真正破甲成功
    const isAlreadyBroken = (a) => {
      if (!a || !a.devinAutomation || !a.devinAutomation.completed) return false;
      const da = a.devinAutomation;
      // 有明确的到账额度才算
      if (da.source === 'has_balance') return true;
      if (da.source === 'success' && da.afterOverageMicros > 0) return true;
      // detected 且有额度
      if (da.source === 'detected' && da.afterOverageMicros > 0) return true;
      return false;
    };
    const alreadyBroken = selectedAccounts.filter(isAlreadyBroken);
    const pendingAccounts = selectedAccounts.filter(a => !isAlreadyBroken(a));

    if (pendingAccounts.length === 0) {
      showCustomAlert(`已勾选的 ${selectedAccounts.length} 个账号均已破甲过，无需重复执行`, 'info');
      return;
    }

    const skipNote = alreadyBroken.length > 0
      ? `（已自动跳过 ${alreadyBroken.length} 个已破甲账号）`
      : '';

    const confirmed = await showCustomConfirm({
      title: '积分破甲 200 刀（活动）',
      message: `将为 ${pendingAccounts.length} 个账号申领 200 刀畅享尊享套餐${skipNote}`,
      subMessage: '仅对额度为 $0.00 且尚未破甲的账号生效，已有额度的账号会自动跳过。无凭证的账号会自动尝试用密码登录获取。',
      confirmText: '开始破甲',
      type: 'info'
    });
    if (!confirmed) return;

    await DevinAutomation.runBatch(pendingAccounts);
  },

  /**
   * 右键菜单 - 绑卡（直接执行绑卡流程）
   */
  async contextMenuGetPaymentLink(accountId) {
    this.closeContextMenu();

    const result = await window.ipcRenderer.invoke('get-accounts');
    if (!result || !result.success) return;

    const account = result.accounts.find(acc => acc.id === accountId);
    if (!account) return;

    // 显示加载提示
    if (typeof showCenterMessage === 'function') {
      showCenterMessage('正在打开浏览器并登录...', 'info', 0);
    }

    try {
      // 根据 AutoBindCard 的用户配置生成卡片和账单信息
      let cardInfo, billingInfo;

      if (typeof AutoBindCard !== 'undefined') {
        // 根据用户配置的卡片模式生成卡片信息
        if (AutoBindCard.config.cardMode === 'bin') {
          // 卡号段模式：使用用户配置的卡号段生成
          cardInfo = AutoBindCard.generateCardInfo();
        } else if (AutoBindCard.config.cardMode === 'batch') {
          // 批量模式：使用批量导入的卡片
          cardInfo = AutoBindCard.getNextBatchCard();
          if (!cardInfo) {
            if (typeof showCenterMessage === 'function') {
              showCenterMessage('批量卡片列表为空，请先在自动绑卡中导入卡片', 'warning', 5000);
            }
            return;
          }
        } else {
          // 完整卡信息模式：使用用户配置的完整卡片信息
          cardInfo = {
            cardNumber: AutoBindCard.config.cardNumber,
            month: AutoBindCard.config.cardExpMonth,
            year: AutoBindCard.config.cardExpYear,
            cvv: AutoBindCard.config.cardCvv
          };
        }

        // 根据用户配置的账单模式生成账单信息
        if (AutoBindCard.config.billingMode === 'custom') {
          // 自定义模式：使用用户配置的账单信息
          billingInfo = {
            name: AutoBindCard.config.billingName,
            country: AutoBindCard.config.billingCountry || 'CN',
            province: AutoBindCard.config.billingState || '',
            city: AutoBindCard.config.billingCity || '',
            district: AutoBindCard.config.billingDistrict || '',
            address: AutoBindCard.config.billingAddress || '',
            address2: AutoBindCard.config.billingAddress2 || '',
            postalCode: AutoBindCard.config.billingPostalCode || ''
          };
        } else {
          // 随机模式：根据用户选择的国家生成随机账单信息
          const country = AutoBindCard.config.billingCountry || 'CN';
          const randomName = AutoBindCard.generateRandomName(country);
          const randomAddress = AutoBindCard.generateRandomAddress(country);
          billingInfo = {
            name: randomName,
            country: randomAddress.country || country,
            province: randomAddress.province || '',
            city: randomAddress.city,
            district: randomAddress.district || '',
            address: randomAddress.address,
            address2: randomAddress.address2 || '',
            postalCode: randomAddress.postalCode
          };
        }
      } else {
        // 如果 AutoBindCard 不可用
        if (typeof showCenterMessage === 'function') {
          showCenterMessage('请先在自动绑卡中配置卡片信息', 'warning', 5000);
        }
        return;
      }

      // 根据填写模式区分处理
      const fillMode = typeof AutoBindCard !== 'undefined' ? AutoBindCard.config.fillMode : 'manual';

      // ========== 获取 Turnstile Token (所有模式都需要) ==========
      // 移除加载提示，让验证弹窗显示
      removeCenterOverlay();

      let turnstileToken = null;
      let cookies = null;
      try {
        // 使用新的内嵌验证弹窗
        const tokenResult = await TurnstileService.getToken();
        if (tokenResult.success && tokenResult.token) {
          turnstileToken = tokenResult.token;
          cookies = tokenResult.cookies || '';
          console.log('[绑卡] Turnstile 验证成功');
        } else {
          throw new Error(tokenResult.error || '验证失败');
        }
      } catch (e) {
        if (typeof showCenterMessage === 'function') {
          showCenterMessage('验证取消或失败: ' + e.message, 'error', 5000);
        }
        return;
      }

      if (fillMode === 'auto') {
        // ========== 自动填写模式 ==========
        if (typeof showCenterMessage === 'function') {
          showCenterMessage('正在获取支付链接...', 'info', 0);
        }

        const linkResult = await window.ipcRenderer.invoke('get-payment-link', {
          email: account.email,
          password: account.password,
          turnstileToken,
          cookies
        });

        // 移除加载提示
        removeCenterOverlay();

        if (linkResult.success && linkResult.paymentLink) {
          if (typeof showCenterMessage === 'function') {
            showCenterMessage('正在自动填写表单...', 'info', 0);
          }

          // 调用auto-fill-payment自动填写表单
          const fillResult = await window.ipcRenderer.invoke('auto-fill-payment', {
            paymentLink: linkResult.paymentLink,
            card: cardInfo,
            billing: billingInfo
          });

          // 移除加载提示
          removeCenterOverlay();

          if (fillResult.success) {
            if (typeof showCenterMessage === 'function') {
              showCenterMessage('表单已自动填写，请在浏览器中确认提交', 'success', 5000);
            }
            if (typeof AutoBindCard !== 'undefined') {
              AutoBindCard.showCardInfoToast(cardInfo, billingInfo);
            }
          } else {
            if (typeof showCenterMessage === 'function') {
              showCenterMessage(`自动填写失败: ${fillResult.error}，请手动填写`, 'warning', 5000);
            }
            if (typeof AutoBindCard !== 'undefined') {
              AutoBindCard.showCardInfoToast(cardInfo, billingInfo);
            }
          }
        } else {
          if (typeof showCenterMessage === 'function') {
            showCenterMessage(linkResult.error || '获取支付链接失败', 'error', 5000);
          }
        }

      } else {
        // ========== 手动填写模式 ==========
        const linkResult = await window.ipcRenderer.invoke('get-payment-link', {
          email: account.email,
          password: account.password,
          turnstileToken,
          cookies
        });

        // 移除加载提示
        removeCenterOverlay();

        if (linkResult.success) {
          if (linkResult.paymentLink) {
            // 手动模式下，调用后端打开链接
            await window.ipcRenderer.invoke('open-in-incognito', linkResult.paymentLink);

            if (typeof showCenterMessage === 'function') {
              showCenterMessage('支付页面已打开，请手动填写以下信息', 'success', 5000);
            }
            if (cardInfo && billingInfo && typeof AutoBindCard !== 'undefined') {
              AutoBindCard.showCardInfoToast(cardInfo, billingInfo);
            }
          } else if (linkResult.needManualVerify) {
            if (typeof showCustomAlert === 'function') {
              showCustomAlert(linkResult.message || '请在浏览器中完成验证码后手动填写卡片信息', 'info');
            }
            if (cardInfo && billingInfo && typeof AutoBindCard !== 'undefined') {
              AutoBindCard.showCardInfoToast(cardInfo, billingInfo);
            }
          }
        } else {
          if (typeof showCenterMessage === 'function') {
            showCenterMessage(linkResult.error || '绑卡失败', 'error', 5000);
          }
        }
      }
    } catch (error) {
      removeCenterOverlay();

      if (typeof showCenterMessage === 'function') {
        showCenterMessage('绑卡失败: ' + error.message, 'error', 5000);
      }
    }
  },

  /**
   * 获取账号 Token（用于没有 apiKey 的账号）
   */
  async getAccountToken(event) {
    event.stopPropagation();

    const btn = event.target.closest('button');
    if (!btn) return;

    const accountId = btn.getAttribute('data-id');
    const accountJson = btn.getAttribute('data-account');

    if (!accountJson) {
      showCustomAlert('无法获取账号信息', 'error');
      return;
    }

    try {
      const account = JSON.parse(accountJson);

      // 打开登录获取 Token 弹窗
      this.openLoginTokenModal(account);

      // 调用 IPC 获取 Token
      const result = await window.ipcRenderer.invoke('login-and-get-tokens', account);

      if (result.success) {
        // 更新状态
        const statusEl = document.getElementById('loginTokenStatus');
        if (statusEl) {
          statusEl.textContent = '成功';
          statusEl.style.color = '#34c759';
        }

        // 添加成功日志
        this.addLoginTokenLog('========== Token 获取成功 ==========', 'success');
        this.addLoginTokenLog(`账号: ${result.account.email}`, 'success');
        this.addLoginTokenLog(`用户名: ${result.account.name || '未知'}`, 'success');
        this.addLoginTokenLog('账号信息已更新到本地文件', 'success');
        this.addLoginTokenLog('', 'info');

        if (result.account.refreshToken && account.email && account.password) {
          try {
            await window.AccountQuery.getAccessToken(
              result.account.refreshToken,
              account.email,
              account.password
            );
          } catch (e) {
          }
        }

        // 刷新账号列表
        await this.loadAccounts();

        // 任务完成后1.5秒自动关闭弹窗
        setTimeout(() => {
          const modal = document.getElementById('loginTokenModal');
          if (modal) modal.style.display = 'none';
        }, 1500);
      } else {
        // 更新状态
        const statusEl = document.getElementById('loginTokenStatus');
        if (statusEl) {
          statusEl.textContent = '失败';
          statusEl.style.color = '#ff3b30';
        }

        // 添加失败日志
        this.addLoginTokenLog('========== Token 获取失败 ==========', 'error');
        this.addLoginTokenLog(`错误: ${result.error}`, 'error');
        this.addLoginTokenLog('', 'info');
        this.addLoginTokenLog('请检查账号密码是否正确，然后重试', 'warning');
      }
    } catch (error) {
      console.error('获取 Token 失败:', error);

      // 更新状态
      const statusEl = document.getElementById('loginTokenStatus');
      if (statusEl) {
        statusEl.textContent = '错误';
        statusEl.style.color = '#ff3b30';
      }

      this.addLoginTokenLog('========== 发生错误 ==========', 'error');
      this.addLoginTokenLog(`错误: ${error.message}`, 'error');
    }
  },

  /**
   * 打开登录获取 Token 弹窗
   */
  openLoginTokenModal(account) {
    const modal = document.getElementById('loginTokenModal');
    const emailEl = document.getElementById('loginTokenEmail');
    const statusEl = document.getElementById('loginTokenStatus');
    const logEl = document.getElementById('loginTokenLog');

    if (!modal) return;

    // 设置账号信息
    if (emailEl) emailEl.textContent = account.email;
    if (statusEl) {
      statusEl.textContent = '进行中...';
      statusEl.style.color = '#007aff';
    }

    // 清空日志
    if (logEl) logEl.innerHTML = '';

    // 显示弹窗
    modal.style.display = 'flex';

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 监听日志消息（先移除旧监听器，防止重复注册导致内存泄漏）
    if (window.ipcRenderer) {
      if (this._loginLogHandler) {
        window.ipcRenderer.removeListener('login-log', this._loginLogHandler);
      }
      this._loginLogHandler = (event, message) => {
        this.addLoginTokenLog(message, 'info');
      };
      window.ipcRenderer.on('login-log', this._loginLogHandler);
    }
  },

  /**
   * 添加登录 Token 日志
   */
  addLoginTokenLog(message, type = 'info') {
    const logEl = document.getElementById('loginTokenLog');
    if (!logEl) return;

    const colors = {
      info: '#a1a1aa',
      success: '#22c55e',
      error: '#ef4444',
      warning: '#f59e0b'
    };

    const div = document.createElement('div');
    div.style.color = colors[type] || colors.info;
    div.textContent = message;
    logEl.appendChild(div);

    // 自动滚动到底部
    logEl.scrollTop = logEl.scrollHeight;
  },

  /**
   * 显示刷新失败错误弹窗
   * @param {string} title - 错误标题
   * @param {Array} hints - 可能原因提示列表
   */
  showRefreshErrorModal(title, hints = []) {
    // 移除已存在的错误弹窗
    const existingModal = document.getElementById('refreshErrorModal');
    if (existingModal) {
      existingModal.remove();
    }

    // 构建可能原因列表
    let hintsHtml = '';
    if (hints.length > 0) {
      hintsHtml = `
        <div style="margin-top: 16px; padding: 12px; background: #fff3cd; border-radius: 8px; border-left: 4px solid #ffc107;">
          <div style="font-weight: 600; color: #856404; margin-bottom: 8px;">可能原因：</div>
          <ul style="margin: 0; padding-left: 20px; color: #856404;">
            ${hints.map(hint => `<li style="margin-bottom: 4px;">${hint}</li>`).join('')}
          </ul>
        </div>
      `;
    }

    // 固定的额外提示
    const defaultHints = `
      <div style="margin-top: 12px; padding: 12px; background: #e7f3ff; border-radius: 8px; border-left: 4px solid #007aff;">
        <div style="font-weight: 600; color: #0056b3; margin-bottom: 8px;">排查建议：</div>
        <ul style="margin: 0; padding-left: 20px; color: #0056b3;">
          <li style="margin-bottom: 4px;">检查邮箱密码是否正确</li>
          <li style="margin-bottom: 4px;">确认网络连接正常</li>
          <li style="margin-bottom: 4px;">查看服务器是否正常运行</li>
          <li style="margin-bottom: 4px;">打开控制台（F12）查看详细日志</li>
        </ul>
      </div>
    `;

    const modal = document.createElement('div');
    modal.id = 'refreshErrorModal';
    modal.className = 'modal-overlay active';
    modal.style.zIndex = '10000';
    modal.innerHTML = `
      <div class="modal-dialog modern-modal" style="max-width: 500px; width: 90%;" onclick="event.stopPropagation()">
        <div class="modern-modal-header">
          <div class="modal-title-row">
            <i data-lucide="alert-circle" style="width: 24px; height: 24px; color: #ff3b30;"></i>
            <h3 style="margin: 0; font-size: 18px; font-weight: 600; color: #1d1d1f;">刷新失败</h3>
          </div>
          <button class="modal-close-btn" onclick="document.getElementById('refreshErrorModal').remove()">
            <i data-lucide="x" style="width: 20px; height: 20px;"></i>
          </button>
        </div>
        <div class="modern-modal-body" style="padding: 20px;">
          <div style="background: #ffebee; padding: 16px; border-radius: 12px; border-left: 4px solid #ff3b30;">
            <div style="display: flex; align-items: flex-start; gap: 12px;">
              <i data-lucide="x-circle" style="width: 20px; height: 20px; color: #ff3b30; flex-shrink: 0; margin-top: 2px;"></i>
              <div style="color: #c62828; font-size: 14px; line-height: 1.5; word-break: break-word;">${title}</div>
            </div>
          </div>
          ${hintsHtml}
          ${defaultHints}
        </div>
        <div class="modern-modal-footer" style="padding: 16px 20px; border-top: 1px solid #e5e5ea; display: flex; justify-content: flex-end;">
          <button onclick="document.getElementById('refreshErrorModal').remove()" 
                  style="padding: 10px 24px; background: #007aff; color: white; border: none; border-radius: 8px; font-size: 14px; font-weight: 500; cursor: pointer; transition: background 0.2s;">
            我知道了
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // 点击遮罩层关闭
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        modal.remove();
      }
    });

    // 初始化图标（仅扫描新弹窗）
    initIcons(modal);
  },

  /**
   * 更新分组筛选下拉菜单
   * @param {Array} accounts - 账号列表
   */
  async updateGroupFilterSelect(accounts) {
    const filterList = document.getElementById('groupFilterList');
    if (!filterList) return;

    // 保存当前选中的值
    let currentValue = this.currentGroupFilter || 'all';

    // 获取自定义分组列表
    let customGroups = [];
    try {
      const result = await window.ipcRenderer.invoke('get-account-groups');
      if (result.success && Array.isArray(result.groups)) {
        customGroups = result.groups;
      }
    } catch (e) {
      console.warn('[分组筛选] 获取分组列表失败:', e.message);
    }

    // 持久化值校验：若 localStorage 恢复出来的分组已经被删除/重命名，自动降级到 'all'
    // 同步清掉 localStorage 中的脏值，避免每次启动都报警
    if (currentValue !== 'all' && customGroups.length > 0 && !customGroups.includes(currentValue)) {
      console.warn(`[分组筛选] 选中分组 "${currentValue}" 已不存在，降级到"全部分组"`);
      this.currentGroupFilter = 'all';
      currentValue = 'all';
      try { localStorage.setItem('accountGroupFilter', 'all'); } catch (e) { /* 静默 */ }
    }

    // 统计每个分组的账号数量
    const groupCounts = { all: accounts ? accounts.length : 0 };
    customGroups.forEach(g => groupCounts[g] = 0);

    if (accounts) {
      accounts.forEach(acc => {
        const group = acc.group || '默认分组';
        if (groupCounts[group] !== undefined) {
          groupCounts[group]++;
        } else {
          groupCounts[group] = 1;
        }
      });
    }

    // 构建自定义下拉菜单项
    let itemsHtml = `
      <div class="dropdown-item group-filter-item${currentValue === 'all' ? ' active' : ''}" data-group="all" onclick="AccountManager.filterByGroup('all'); updateGroupFilterLabel('全部分组'); hideGroupMenu();">
        <i data-lucide="layers" style="width: 14px; height: 14px; margin-right: 6px;"></i> 全部分组 <span style="color: #86868b; font-size: 11px; margin-left: auto;">${groupCounts.all}</span>
      </div>
    `;

    customGroups.forEach(g => {
      const count = groupCounts[g] || 0;
      const isActive = currentValue === g;
      const icon = g === '默认分组' ? 'folder' : 'folder';
      const safeG = escapeHtml(g);
      itemsHtml += `
        <div class="dropdown-item group-filter-item${isActive ? ' active' : ''}" data-group="${safeG}" onclick="AccountManager.filterByGroup('${safeG}'); updateGroupFilterLabel('${safeG}'); hideGroupMenu();">
          <i data-lucide="${icon}" style="width: 14px; height: 14px; margin-right: 6px;"></i> ${safeG} <span style="color: #86868b; font-size: 11px; margin-left: auto;">${count}</span>
        </div>
      `;
    });

    filterList.innerHTML = itemsHtml;

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 更新按钮标签
    const label = document.getElementById('groupFilterLabel');
    if (label) {
      label.textContent = currentValue === 'all' ? '全部分组' : currentValue;
    }
  },

  /**
   * 按分组筛选账号列表（隐藏/显示对应分组）
   * @param {string} groupValue - 分组值，'all'表示显示全部
   */
  filterByGroup(groupValue) {
    this.currentGroupFilter = groupValue;

    // 持久化用户选择到 localStorage，下次打开主软件保持同一分组
    try { localStorage.setItem('accountGroupFilter', groupValue || 'all'); } catch (e) { /* localStorage 不可用就静默 */ }

    const accountRows = document.querySelectorAll('.account-item:not(.header)');
    const groupHeaders = document.querySelectorAll('.account-group-header');

    if (groupValue === 'all') {
      // 显示所有账号和分组标题
      accountRows.forEach(row => row.style.display = '');
      groupHeaders.forEach(header => header.style.display = '');
    } else {
      // 根据账号的data-account-group属性筛选
      accountRows.forEach(row => {
        const accountGroup = row.getAttribute('data-account-group') || '默认分组';
        const isInGroup = accountGroup === groupValue;
        row.style.display = isInGroup ? '' : 'none';
      });

      // 隐藏所有类型分组标题（因为我们是按自定义分组筛选）
      groupHeaders.forEach(header => header.style.display = 'none');
    }

    // 重新计算可见账号的序号
    this.updateVisibleAccountIndexes();

    // 重置多选状态
    this.lastClickedIndex = -1;
    this.updateSelectAllState();

    // 分组筛选后叠加搜索关键词（两者同时生效）
    if (this.currentSearchKeyword) {
      this.applySearchFilter(this.currentSearchKeyword);
    }
  },

  /**
   * 判断单个账号是否匹配搜索关键词（全字段：邮箱/类型/备注/分组/状态文字/积分/配额数字）
   * @param {object} acc 账号对象
   * @param {string} keyword 已 trim 的小写关键词
   * @returns {boolean}
   */
  matchesSearchKeyword(acc, keyword) {
    if (!keyword) return true;
    if (!acc) return false;
    const kw = String(keyword).toLowerCase();

    // 基础文字字段：邮箱 / 类型 / 备注 / 自定义分组
    const textFields = [acc.email, acc.type, acc.note, acc.group];

    // 手动冻结状态文字
    if (acc.manualFrozen) {
      textFields.push('冻结', 'frozen', '已冻结', '❄️');
    }

    // 待重置状态（阈值与插件 accountHealth.switchThreshold 保持一致）
    const QUOTA_RESET_THRESHOLD = 5;
    const nowSec = Math.floor(Date.now() / 1000);
    const dailyWaiting = typeof acc.dailyQuotaRemainingPercent === 'number'
      && acc.dailyQuotaRemainingPercent <= QUOTA_RESET_THRESHOLD
      && !!acc.dailyQuotaResetAtUnix
      && acc.dailyQuotaResetAtUnix > nowSec;
    const weeklyWaiting = typeof acc.weeklyQuotaRemainingPercent === 'number'
      && acc.weeklyQuotaRemainingPercent <= QUOTA_RESET_THRESHOLD
      && !!acc.weeklyQuotaResetAtUnix
      && acc.weeklyQuotaResetAtUnix > nowSec;
    if (dailyWaiting || weeklyWaiting) {
      textFields.push('待重置', '重置', 'waiting', 'reset');
    }

    // Token 状态文字（与 loadAccounts 的 getTokenStatus 文案保持一致）
    if (!acc.apiKey && !acc.idToken) {
      textFields.push('未获取 Token', '未获取', 'no token');
    } else {
      const isDevinToken = acc.idToken && (acc.idToken.startsWith('auth1_') || acc.idToken.startsWith('devin-session-token$'));
      if (isDevinToken) {
        textFields.push('Token 正常', 'token 正常', '正常');
      } else if (acc.idToken && !acc.apiKey) {
        textFields.push('Token 可用', 'token 可用', '可用');
      } else if (!acc.refreshToken) {
        textFields.push('Token 不完整', 'token 不完整', '不完整');
      } else {
        textFields.push('Token 正常', 'token 正常', '正常');
      }
    }

    // 低额度状态文字（日或周配额 < 20%）
    const lowDaily = typeof acc.dailyQuotaRemainingPercent === 'number' && acc.dailyQuotaRemainingPercent < 20;
    const lowWeekly = typeof acc.weeklyQuotaRemainingPercent === 'number' && acc.weeklyQuotaRemainingPercent < 20;
    if (lowDaily || lowWeekly) {
      textFields.push('低额度', '低配额', 'low');
    }

    // 文字字段包含匹配（不分大小写）
    for (const f of textFields) {
      if (f && String(f).toLowerCase().includes(kw)) return true;
    }

    // 纯数字搜索：积分/配额/上限等数值字段包含匹配
    if (/^\d+(\.\d+)?$/.test(kw)) {
      const numFields = [
        acc.credits,
        acc.dailyQuotaRemainingPercent,
        acc.weeklyQuotaRemainingPercent,
        acc.monthlyPromptCredits,
        acc.monthlyFlowCredits,
        acc.availablePromptCredits,
        acc.availableFlowCredits
      ];
      for (const n of numFields) {
        if (typeof n === 'number' && String(n).includes(kw)) return true;
      }
    }

    return false;
  },

  /**
   * 应用实时搜索过滤（与分组筛选叠加：两者同时满足才显示）
   * 在 oninput 时调用，原地显隐 .account-item 行，不重建 DOM
   * @param {string} keyword 搜索关键词（未处理）
   */
  applySearchFilter(keyword) {
    this.currentSearchKeyword = (keyword || '').trim();
    const kw = this.currentSearchKeyword.toLowerCase();
    const rows = document.querySelectorAll('.account-item:not(.header)');
    const groupHeaders = document.querySelectorAll('.account-group-header');
    const groupFilter = this.currentGroupFilter || 'all';

    // 按 email 映射账号数据，行遍历时 O(1) 查找
    const accountsMap = new Map();
    (this.currentAccounts || []).forEach(a => {
      if (a && a.email) accountsMap.set(a.email, a);
    });

    // 每个类型分组可见账号计数，决定分组标题是否显示
    const visibleCountByGroup = {};

    rows.forEach(row => {
      // 分组筛选条件（叠加保留）
      let passGroup = true;
      if (groupFilter !== 'all') {
        const accountGroup = row.getAttribute('data-account-group') || '默认分组';
        passGroup = (accountGroup === groupFilter);
      }

      // 搜索条件
      let passSearch = true;
      if (kw) {
        const email = row.getAttribute('data-email');
        const acc = accountsMap.get(email);
        passSearch = this.matchesSearchKeyword(acc, kw);
      }

      const visible = passGroup && passSearch;
      row.style.display = visible ? '' : 'none';

      if (visible) {
        const typeGroup = row.getAttribute('data-group') || '';
        visibleCountByGroup[typeGroup] = (visibleCountByGroup[typeGroup] || 0) + 1;
      }
    });

    // 类型分组标题显示控制
    groupHeaders.forEach(header => {
      if (groupFilter !== 'all') {
        // 按自定义分组过滤时，类型分组标题统一隐藏（与 filterByGroup 原逻辑保持一致）
        header.style.display = 'none';
      } else {
        const typeGroup = header.getAttribute('data-group') || '';
        header.style.display = (visibleCountByGroup[typeGroup] > 0) ? '' : 'none';
      }
    });

    // 搜索无结果整列空提示
    const listEl = document.getElementById('accountsList');
    if (listEl) {
      const hasAnyVisible = Array.from(rows).some(r => r.style.display !== 'none');
      let emptyEl = listEl.querySelector('.account-search-empty');
      if (!hasAnyVisible && kw) {
        const text = `未找到匹配「${this.currentSearchKeyword}」的账号`;
        if (!emptyEl) {
          emptyEl = document.createElement('div');
          emptyEl.className = 'account-search-empty';
          emptyEl.textContent = text;
          listEl.appendChild(emptyEl);
        } else {
          emptyEl.textContent = text;
        }
      } else if (emptyEl) {
        emptyEl.remove();
      }
    }

    // 清空按钮显隐
    const clearBtn = document.getElementById('accountSearchClearBtn');
    if (clearBtn) clearBtn.style.display = kw ? '' : 'none';

    // 重新计算可见账号序号 + 重置选择态
    this.updateVisibleAccountIndexes();
    this.lastClickedIndex = -1;
    this.updateSelectAllState();
  },

  /**
   * 更新可见账号的序号，让筛选后的账号序号从1开始重新计数
   */
  updateVisibleAccountIndexes() {
    const accountRows = document.querySelectorAll('.account-item:not(.header)');
    let visibleIndex = 1;

    accountRows.forEach(row => {
      if (row.style.display !== 'none') {
        // 找到序号列并更新
        const indexCell = row.querySelector('.acc-col-index');
        if (indexCell) {
          indexCell.textContent = visibleIndex++;
        }
      }
    });
  },

  /**
   * 绑定账号行点击事件（支持Ctrl+Shift多选）
   */
  bindRowClickEvents() {
    const accountRows = document.querySelectorAll('.account-item:not(.header)');
    accountRows.forEach((row, index) => {
      // 存储索引到DOM元素
      row.setAttribute('data-row-index', index);

      // macOS 上 Ctrl+click 会触发 contextmenu 而非 click，拦截并转为选择逻辑
      row.addEventListener('contextmenu', (e) => {
        if (e.ctrlKey) {
          e.preventDefault();
          e.stopPropagation();
          // 排除交互元素
          if (e.target.closest('.password-toggle') ||
            e.target.closest('.acc-col-password') ||
            e.target.closest('.acc-col-note') ||
            e.target.closest('.acc-col-actions') ||
            e.target.closest('.acc-col-email')) {
            return;
          }
          this.handleRowClick(e, index);
        }
      });

      row.addEventListener('click', (e) => {
        // 如果点击的是密码切换按钮、备注编辑区域等交互元素，不处理
        if (e.target.closest('.password-toggle') ||
          e.target.closest('.acc-col-password') ||
          e.target.closest('.acc-col-note') ||
          e.target.closest('.acc-col-actions') ||
          e.target.closest('.acc-col-email')) {
          return;
        }

        // 复选框列：普通点击让浏览器默认处理，Shift/Ctrl 走多选逻辑
        if (e.target.closest('.acc-col-checkbox')) {
          if (e.shiftKey || e.ctrlKey || e.metaKey) {
            e.preventDefault();
            this.handleRowClick(e, index);
          } else {
            // 普通点击复选框，记录索引供后续 Shift 使用
            this.lastClickedIndex = index;
            this.updateSelectAllState();
          }
          return;
        }

        this.handleRowClick(e, index);
      });
    });
  },

  /**
   * 处理账号行点击事件（支持Ctrl和Shift多选）
   * @param {MouseEvent} e - 点击事件
   * @param {number} currentIndex - 当前点击的行索引
   */
  handleRowClick(e, currentIndex) {
    const checkboxes = Array.from(document.querySelectorAll('.account-checkbox'));
    const currentCheckbox = checkboxes[currentIndex];

    if (!currentCheckbox) return;

    if (e.ctrlKey || e.metaKey) {
      // Ctrl+点击：切换当前行的选中状态
      currentCheckbox.checked = !currentCheckbox.checked;
      this.lastClickedIndex = currentIndex;
    } else if (e.shiftKey && this.lastClickedIndex >= 0) {
      // Shift+点击：选择从上次点击到当前点击的范围（含两端）
      const startIndex = Math.min(this.lastClickedIndex, currentIndex);
      const endIndex = Math.max(this.lastClickedIndex, currentIndex);

      for (let i = startIndex; i <= endIndex; i++) {
        if (checkboxes[i]) {
          checkboxes[i].checked = true;
        }
      }
      // Shift 选完后也更新 lastClickedIndex，方便连续 Shift 选择
      this.lastClickedIndex = currentIndex;
    } else if (e.shiftKey && this.lastClickedIndex < 0) {
      // 没有上次点击记录时，Shift+点击当作首次选中
      currentCheckbox.checked = true;
      this.lastClickedIndex = currentIndex;
    } else {
      // 普通点击：只切换当前行，不影响其他已选中的复选框
      currentCheckbox.checked = !currentCheckbox.checked;
      this.lastClickedIndex = currentIndex;
    }

    // 更新全选复选框状态
    this.updateSelectAllState();
  },

  /**
   * 全选/取消全选（所有账号）
   */
  toggleSelectAll(event) {
    const selectAllCheckbox = event.target;
    const isChecked = selectAllCheckbox.checked;
    const checkboxes = document.querySelectorAll('.account-checkbox');

    checkboxes.forEach(checkbox => {
      checkbox.checked = isChecked;
    });

    // 同时更新所有分组全选复选框状态
    this.updateAllGroupSelectAllState();
  },

  /**
   * 分组全选/取消全选
   * @param {Event} event - 事件对象
   * @param {string} groupName - 分组名称
   */
  toggleGroupSelectAll(event, groupName) {
    const groupCheckbox = event.target;
    const isChecked = groupCheckbox.checked;
    // 只选中该分组内的账号复选框
    const checkboxes = document.querySelectorAll(`.account-checkbox[data-group="${groupName}"]`);

    checkboxes.forEach(checkbox => {
      checkbox.checked = isChecked;
    });

    // 更新总全选复选框状态
    this.updateSelectAllState();
  },

  /**
   * 更新全选复选框状态（同时更新分组全选状态）
   */
  updateSelectAllState() {
    const checkboxes = document.querySelectorAll('.account-checkbox');
    const selectAllCheckbox = document.getElementById('selectAllAccounts');

    if (!selectAllCheckbox || checkboxes.length === 0) return;

    const checkedCount = Array.from(checkboxes).filter(cb => cb.checked).length;
    selectAllCheckbox.checked = checkedCount === checkboxes.length;
    selectAllCheckbox.indeterminate = checkedCount > 0 && checkedCount < checkboxes.length;

    // 更新所有分组全选复选框状态
    this.updateAllGroupSelectAllState();
  },

  /**
   * 更新所有分组全选复选框状态
   */
  updateAllGroupSelectAllState() {
    const groupCheckboxes = document.querySelectorAll('.group-select-all');
    groupCheckboxes.forEach(groupCheckbox => {
      const groupName = groupCheckbox.getAttribute('data-group');
      this.updateGroupSelectAllState(groupName);
    });
  },

  /**
   * 更新指定分组的全选复选框状态
   * @param {string} groupName - 分组名称
   */
  updateGroupSelectAllState(groupName) {
    const groupCheckbox = document.querySelector(`.group-select-all[data-group="${groupName}"]`);
    const checkboxes = document.querySelectorAll(`.account-checkbox[data-group="${groupName}"]`);

    if (!groupCheckbox || checkboxes.length === 0) return;

    const checkedCount = Array.from(checkboxes).filter(cb => cb.checked).length;
    groupCheckbox.checked = checkedCount === checkboxes.length;
    groupCheckbox.indeterminate = checkedCount > 0 && checkedCount < checkboxes.length;
  },

  /**
   * 获取选中的账号ID列表（只返回可见的账号，排除被分组筛选隐藏的账号）
   */
  getSelectedAccountIds() {
    const checkboxes = document.querySelectorAll('.account-checkbox:checked');
    // 过滤掉被隐藏的账号行（分组筛选时，不匹配的账号会被设置 display:none）
    return Array.from(checkboxes)
      .filter(cb => {
        const row = cb.closest('.account-item');
        return row && row.style.display !== 'none';
      })
      .map(cb => cb.getAttribute('data-account-id'));
  },

  /**
   * 获取选中的账号邮箱列表（只返回可见的账号，排除被分组筛选隐藏的账号）
   */
  getSelectedAccountEmails() {
    const checkboxes = document.querySelectorAll('.account-checkbox:checked');
    // 过滤掉被隐藏的账号行（分组筛选时，不匹配的账号会被设置 display:none）
    return Array.from(checkboxes)
      .filter(cb => {
        const row = cb.closest('.account-item');
        return row && row.style.display !== 'none';
      })
      .map(cb => cb.getAttribute('data-account-email'));
  },

  /**
   * 获取选中的账号对象列表
   */
  async getSelectedAccounts() {
    const selectedIds = this.getSelectedAccountIds();
    if (selectedIds.length === 0) {
      return [];
    }

    const result = await window.ipcRenderer.invoke('get-accounts');
    if (!result.success || !result.accounts) {
      return [];
    }

    return result.accounts.filter(acc => selectedIds.includes(acc.id));
  },

  /**
   * 多选账号移动到指定分组 - 弹窗选择分组
   */
  async moveSelectedAccountsToGroup() {
    const selectedIds = this.getSelectedAccountIds();
    if (selectedIds.length === 0) {
      showCustomAlert('请先选择要移动的账号', 'warning');
      return;
    }

    // 获取分组列表
    let groups = ['默认分组'];
    try {
      const result = await window.ipcRenderer.invoke('get-account-groups');
      if (result.success && Array.isArray(result.groups)) {
        groups = result.groups;
      }
    } catch (e) {
      console.warn('[移动分组] 获取分组列表失败:', e.message);
    }

    // 生成自定义下拉选项 HTML
    const groupOptionsHtml = groups.map((g, index) => {
      const safeG = escapeHtml(g);
      return `
      <div class="custom-select-option${index === 0 ? ' selected' : ''}" data-value="${safeG}" 
        onclick="AccountManager.selectMoveToGroup('${safeG}')"
        style="padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;${index === 0 ? ' background: rgba(0, 122, 255, 0.1);' : ''}"
        onmouseover="this.style.background='rgba(0, 122, 255, 0.1)'" 
        onmouseout="this.style.background='${index === 0 ? 'rgba(0, 122, 255, 0.1)' : 'transparent'}'">
        <i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
        ${safeG}
      </div>
    `;
    }).join('');

    // 创建选择分组弹窗
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.id = 'moveToGroupOverlay';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modern-modal';
    dialog.style.maxWidth = '400px';

    dialog.innerHTML = `
      <div class="modern-modal-header">
        <div class="modal-title-row">
          <i data-lucide="folder-input" style="width: 24px; height: 24px; color: #007aff;"></i>
          <h3 class="modal-title">移动到分组</h3>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('moveToGroupOverlay').remove()">
          <i data-lucide="x" style="width: 20px; height: 20px;"></i>
        </button>
      </div>
      <div class="modern-modal-body">
        <div style="margin-bottom: 16px; font-size: 14px; color: #1d1d1f;">
          已选择 <strong style="color: #007aff;">${selectedIds.length}</strong> 个账号
        </div>
        
        <div style="margin-bottom: 16px; position: relative;">
          <label style="display: block; font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">选择目标分组：</label>
          <!-- 自定义下拉菜单 -->
          <div class="custom-select-container" style="position: relative;">
            <div id="moveToGroupTrigger" class="custom-select-trigger"
              onclick="AccountManager.toggleMoveToGroupDropdown()"
              style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; 
                     border: 1px solid #e5e5ea; border-radius: 8px; cursor: pointer;
                     background: rgba(255, 255, 255, 0.95); font-size: 13px;">
              <span id="moveToGroupLabel">
                <i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
                ${groups[0]}
              </span>
              <i data-lucide="chevron-down" style="width: 16px; height: 16px; color: #86868b;"></i>
            </div>
            <div id="moveToGroupDropdown" class="custom-select-dropdown" 
              style="display: none; position: absolute; top: 100%; left: 0; right: 0; z-index: 1000;
                     background: rgba(255, 255, 255, 0.95); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
                     border: 1px solid #e5e5ea; border-radius: 8px; margin-top: 4px;
                     max-height: 200px; overflow-y: auto; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);">
              ${groupOptionsHtml}
            </div>
            <!-- 隐藏的input用于存储选中值 -->
            <input type="hidden" id="moveToGroupSelect" value="${groups[0]}">
          </div>
        </div>
      </div>
      <div class="modern-modal-footer">
        <button class="btn btn-secondary" onclick="document.getElementById('moveToGroupOverlay').remove()">
          <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          取消
        </button>
        <button class="btn btn-primary" id="confirmMoveToGroupBtn">
          <i data-lucide="check" style="width: 16px; height: 16px;"></i>
          确定移动
        </button>
      </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    // 清理函数：移除弹窗时同时清理已移到 body 的下拉框
    const cleanupAndRemove = () => {
      const bodyDropdown = document.getElementById('moveToGroupDropdown');
      if (bodyDropdown && bodyDropdown.dataset.movedToBody) {
        bodyDropdown.remove();
      }
      overlay.remove();
    };

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 关闭按钮绑定清理
    const closeBtn = dialog.querySelector('.modal-close-btn');
    if (closeBtn) {
      closeBtn.onclick = cleanupAndRemove;
    }

    // 确定按钮事件
    document.getElementById('confirmMoveToGroupBtn').onclick = async () => {
      const targetGroup = document.getElementById('moveToGroupSelect').value;

      try {
        const result = await window.ipcRenderer.invoke('move-accounts-to-group', {
          accountIds: selectedIds,
          targetGroup: targetGroup
        });

        if (result.success) {
          cleanupAndRemove();
          if (typeof showToast === 'function') {
            showToast(`已将 ${result.movedCount} 个账号移动到分组【${targetGroup}】`, 'success');
          } else {
            showCustomAlert(`已将 ${result.movedCount} 个账号移动到分组【${targetGroup}】`, 'success');
          }
          // 刷新账号列表
          this.loadAccounts();
        } else {
          showCustomAlert(result.error || '移动失败', 'error');
        }
      } catch (e) {
        showCustomAlert('移动账号失败: ' + e.message, 'error');
      }
    };

    // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
    bindSafeOverlayClose(overlay, () => cleanupAndRemove());
  },

  /**
   * 切换"移动到分组"下拉框显示/隐藏
   * 注意：由于弹窗 .modern-modal 有 overflow:hidden，会截断下拉菜单，
   * 因此需要将下拉框移到 body 下面以确保正确显示
   */
  toggleMoveToGroupDropdown() {
    let dropdown = document.getElementById('moveToGroupDropdown');
    const trigger = document.getElementById('moveToGroupTrigger');

    if (!trigger) return;

    // 如果下拉框还在弹窗内部，需要移到 body 下面避免被 overflow:hidden 截断
    if (dropdown && dropdown.parentElement && !dropdown.dataset.movedToBody) {
      const clonedDropdown = dropdown.cloneNode(true);
      clonedDropdown.id = 'moveToGroupDropdown';
      clonedDropdown.dataset.movedToBody = 'true';
      document.body.appendChild(clonedDropdown);
      // 隐藏原来的下拉框
      dropdown.style.display = 'none';
      dropdown.id = 'moveToGroupDropdown_old';
      dropdown = clonedDropdown;

      // 重新绑定选项点击事件
      dropdown.querySelectorAll('.custom-select-option').forEach(opt => {
        opt.onclick = () => {
          this.selectMoveToGroup(opt.dataset.value);
        };
      });
    }

    // 获取最新的下拉框引用（可能是移动后的）
    dropdown = document.getElementById('moveToGroupDropdown');
    if (!dropdown) return;

    const isVisible = dropdown.style.display === 'block';

    if (isVisible) {
      dropdown.style.display = 'none';
    } else {
      // 计算触发器位置（fixed 定位相对于视口）
      const triggerRect = trigger.getBoundingClientRect();

      dropdown.style.position = 'fixed';
      dropdown.style.left = triggerRect.left + 'px';
      dropdown.style.top = (triggerRect.bottom + 4) + 'px';
      dropdown.style.width = triggerRect.width + 'px';
      dropdown.style.zIndex = '99999';

      // 检查是否超出视口底部，如果是则显示在上方
      const dropdownHeight = 200; // max-height
      const viewportHeight = window.innerHeight;
      if (triggerRect.bottom + 4 + dropdownHeight > viewportHeight) {
        dropdown.style.top = (triggerRect.top - dropdownHeight - 4) + 'px';
      }

      dropdown.style.display = 'block';
      dropdown.style.opacity = '1';
      dropdown.style.visibility = 'visible';

      // 点击其他区域关闭下拉框
      const closeHandler = (e) => {
        if (!e.target.closest('#moveToGroupDropdown') &&
          !e.target.closest('#moveToGroupTrigger')) {
          dropdown.style.display = 'none';
          document.removeEventListener('click', closeHandler);
        }
      };
      setTimeout(() => document.addEventListener('click', closeHandler), 10);
    }

    // 刷新图标
    if (typeof lucide !== 'undefined') lucide.createIcons();
  },

  /**
   * 选择目标分组
   * @param {string} groupName - 分组名称
   */
  selectMoveToGroup(groupName) {
    // 更新隐藏input的值
    const hiddenInput = document.getElementById('moveToGroupSelect');
    if (hiddenInput) hiddenInput.value = groupName;

    // 更新显示文本
    const labelEl = document.getElementById('moveToGroupLabel');
    if (labelEl) {
      labelEl.innerHTML = `
        <i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
        ${groupName}
      `;
    }

    // 更新选中状态样式
    const dropdown = document.getElementById('moveToGroupDropdown');
    if (dropdown) {
      dropdown.querySelectorAll('.custom-select-option').forEach(opt => {
        if (opt.dataset.value === groupName) {
          opt.classList.add('selected');
          opt.style.background = 'rgba(0, 122, 255, 0.1)';
        } else {
          opt.classList.remove('selected');
          opt.style.background = 'transparent';
        }
      });
      // 关闭下拉框
      dropdown.style.display = 'none';
    }

    // 刷新图标
    if (typeof lucide !== 'undefined') lucide.createIcons();
  },

  // ======================== 自定义导出功能 ========================

  /**
   * 可导出字段定义（key → 显示名 + 取值函数）
   */
  _exportFieldDefs() {
    return [
      { key: 'email',        label: '邮箱',           fn: a => a.email || '' },
      { key: 'password',     label: '密码',           fn: a => a.password || '' },
      { key: 'apiKey',       label: 'API Key',        fn: a => a.apiKey || '' },
      { key: 'refreshToken', label: 'Refresh Token',  fn: a => a.refreshToken || '' },
      { key: 'idToken',      label: 'ID Token',       fn: a => a.idToken || '' },
      { key: 'name',         label: '姓名',           fn: a => a.name || a.firstName || '' },
      { key: 'remark',       label: '备注',           fn: a => a.remark || a.note || '' },
      { key: 'group',        label: '分组',           fn: a => a.group || '默认分组' },
      { key: 'type',         label: '套餐类型',       fn: a => a.type || '-' },
      { key: 'credits',      label: '剩余积分',       fn: a => a.credits ?? a.remainingCredits ?? '' },
      { key: 'usedCredits',  label: '已用积分',       fn: a => a.usedCredits ?? '' },
      { key: 'authMethod',   label: '认证方式',       fn: a => a.authMethod || a.authProvider || '' },
      { key: 'createdAt',    label: '创建时间',       fn: a => a.createdAt ? new Date(a.createdAt).toLocaleString('zh-CN') : '' },
    ];
  },

  /**
   * 常用预设模板
   */
  _exportPresets() {
    return [
      { name: '邮箱 + 密码',            fields: ['email', 'password'] },
      { name: '邮箱 + 密码 + API Key',  fields: ['email', 'password', 'apiKey'] },
      { name: '仅 API Key',              fields: ['apiKey'] },
      { name: '仅 Refresh Token',        fields: ['refreshToken'] },
      { name: '邮箱 + Refresh Token',   fields: ['email', 'refreshToken'] },
      { name: '完整信息',                fields: ['email', 'password', 'apiKey', 'refreshToken', 'name', 'remark', 'group', 'type', 'credits'] },
    ];
  },

  /**
   * 分隔符选项
   */
  _exportSeparators() {
    return [
      { key: 'space',    label: '空格',      value: ' ' },
      { key: 'tab',      label: 'Tab',       value: '\t' },
      { key: 'pipe',     label: '|',         value: '|' },
      { key: 'comma',    label: ',（逗号）', value: ',' },
      { key: 'colon',    label: ':（冒号）', value: ':' },
      { key: '----',     label: '----',      value: '----' },
      { key: 'newline',  label: '换行（多行）', value: '\n' },
    ];
  },

  /**
   * 显示自定义导出弹窗
   */
  async showCustomExportDialog() {
    try {
    // 获取选中账号
    const selectedAccounts = await this.getSelectedAccounts();
    if (selectedAccounts.length === 0) {
      showCustomAlert('请先选择要导出的账号（勾选复选框）', 'warning');
      return;
    }

    // 注意：不再在弹窗打开前补齐 API 密钥，改为实际导出时按需补齐

    // 缓存到临时变量供后续使用
    this._customExportAccounts = selectedAccounts;

    const fields = this._exportFieldDefs();
    const presets = this._exportPresets();
    const separators = this._exportSeparators();

    // 默认选中「邮箱 + 密码」
    const defaultFields = ['email', 'password'];

    const overlay = document.createElement('div');
    overlay.id = 'customExportOverlay';
    overlay.className = 'modal-overlay active';
    overlay.style.zIndex = '10000';
    overlay.innerHTML = `
      <div class="modal-dialog modern-modal" style="width: 640px; max-width: 92vw; max-height: 88vh; display: flex; flex-direction: column;" onclick="event.stopPropagation()">
        <div class="modern-modal-header" style="flex-shrink: 0;">
          <h3 class="modal-title">
            <i data-lucide="settings-2" style="width: 18px; height: 18px;"></i>
            自定义导出
          </h3>
          <button class="modal-close-btn" onclick="document.getElementById('customExportOverlay').remove()">
            <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          </button>
        </div>
        <div class="modern-modal-body" style="flex: 1; overflow-y: auto; padding: 16px 20px;">
          <!-- 账号数量提示 -->
          <div style="margin-bottom: 14px; padding: 8px 12px; background: rgba(0, 122, 255, 0.06); border: 1px solid rgba(0, 122, 255, 0.15); border-radius: 8px; font-size: 12px; color: var(--text-main, #1d1d1f);">
            已选择 <b>${selectedAccounts.length}</b> 个账号
          </div>

          <!-- 预设模板 -->
          <div style="margin-bottom: 16px;">
            <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">常用预设</label>
            <div style="display: flex; flex-wrap: wrap; gap: 6px;">
              ${presets.map((p, i) => `
                <button class="custom-export-preset-btn" data-preset-idx="${i}"
                  style="padding: 5px 12px; font-size: 12px; border-radius: 14px; border: 1px solid var(--border, #e5e5ea); background: var(--glass-bg, rgba(255,255,255,0.65)); color: var(--text-main, #1d1d1f); cursor: pointer; transition: all .2s; font-weight: 500;"
                  onclick="AccountManager._applyExportPreset(${i})">${p.name}</button>
              `).join('')}
            </div>
          </div>

          <!-- 字段选择 -->
          <div style="margin-bottom: 16px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
              <label style="font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f);">导出字段</label>
              <div style="display: flex; gap: 6px;">
                <button style="font-size: 11px; padding: 2px 8px; border-radius: 10px; border: 1px solid var(--border, #e5e5ea); background: transparent; color: #007aff; cursor: pointer;" onclick="AccountManager._toggleAllExportFields(true)">全选</button>
                <button style="font-size: 11px; padding: 2px 8px; border-radius: 10px; border: 1px solid var(--border, #e5e5ea); background: transparent; color: #86868b; cursor: pointer;" onclick="AccountManager._toggleAllExportFields(false)">全不选</button>
              </div>
            </div>
            <div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;">
              ${fields.map(f => `
                <label style="display: flex; align-items: center; gap: 6px; padding: 7px 10px; border-radius: 8px; border: 1px solid var(--border, #e5e5ea); cursor: pointer; transition: all .2s; font-size: 12px; background: var(--glass-bg, rgba(255,255,255,0.65));"
                  class="custom-export-field-label">
                  <input type="checkbox" class="custom-export-field-cb" value="${f.key}" ${defaultFields.includes(f.key) ? 'checked' : ''}
                    onchange="AccountManager._updateExportPreview()" style="accent-color: #007aff;">
                  <span style="color: var(--text-main, #1d1d1f); font-weight: 500;">${f.label}</span>
                </label>
              `).join('')}
            </div>
          </div>

          <!-- 分隔符选择 -->
          <div style="margin-bottom: 16px;">
            <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">字段分隔符</label>
            <div style="display: flex; flex-wrap: wrap; gap: 6px;">
              ${separators.map((s, i) => `
                <label style="display: flex; align-items: center; gap: 4px; padding: 5px 10px; border-radius: 14px; border: 1px solid var(--border, #e5e5ea); cursor: pointer; font-size: 12px; transition: all .2s; background: var(--glass-bg, rgba(255,255,255,0.65));"
                  class="custom-export-sep-label">
                  <input type="radio" name="customExportSep" value="${s.key}" ${i === 0 ? 'checked' : ''}
                    onchange="AccountManager._updateExportPreview()" style="accent-color: #007aff; width: 12px; height: 12px;">
                  <span style="color: var(--text-main, #1d1d1f); font-weight: 500;">${s.label}</span>
                </label>
              `).join('')}
            </div>
          </div>

          <!-- 实时预览 -->
          <div>
            <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">导出预览（前 3 条）</label>
            <pre id="customExportPreview" style="padding: 12px; background: var(--code-bg, #f5f5f7); border-radius: 8px; font-size: 11px; font-family: 'SF Mono', 'Menlo', monospace; color: var(--text-main, #1d1d1f); overflow-x: auto; white-space: pre-wrap; word-break: break-all; max-height: 140px; border: 1px solid var(--border, #e5e5ea); line-height: 1.6; margin: 0;"></pre>
          </div>
        </div>
        <div class="modern-modal-footer" style="flex-shrink: 0; display: flex; gap: 8px; justify-content: flex-end; align-items: center;">
          <label style="display: flex; align-items: center; gap: 4px; margin-right: auto; cursor: pointer; font-size: 12px; color: #ff3b30; user-select: none;">
            <input type="checkbox" id="customExportDeleteAfter" style="accent-color: #ff3b30; width: 13px; height: 13px;">
            <span>导出后删除</span>
          </label>
          <button class="btn btn-secondary" onclick="document.getElementById('customExportOverlay').remove()">取消</button>
          <button class="btn btn-secondary" onclick="AccountManager._doCustomExport('clipboard')">
            <i data-lucide="clipboard-copy" style="width: 14px; height: 14px;"></i> 复制到剪贴板
          </button>
          <button class="btn btn-primary" onclick="AccountManager._doCustomExport('file')">
            <i data-lucide="download" style="width: 14px; height: 14px;"></i> 保存到文件
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    // 初始化 Lucide 图标
    if (window.lucide) window.lucide.createIcons();

    // 初始预览
    this._updateExportPreview();
    } catch (error) {
      console.error('[自定义导出] 弹窗打开失败:', error);
      showCustomAlert('自定义导出失败: ' + error.message, 'error');
    }
  },

  /**
   * 应用预设模板
   */
  _applyExportPreset(idx) {
    const presets = this._exportPresets();
    const preset = presets[idx];
    if (!preset) return;

    // 取消所有勾选，再勾选预设指定的字段
    document.querySelectorAll('.custom-export-field-cb').forEach(cb => {
      cb.checked = preset.fields.includes(cb.value);
    });

    // 高亮当前预设按钮
    document.querySelectorAll('.custom-export-preset-btn').forEach(btn => {
      btn.style.background = 'var(--glass-bg, rgba(255,255,255,0.65))';
      btn.style.color = 'var(--text-main, #1d1d1f)';
      btn.style.borderColor = 'var(--border, #e5e5ea)';
    });
    const activeBtn = document.querySelector(`.custom-export-preset-btn[data-preset-idx="${idx}"]`);
    if (activeBtn) {
      activeBtn.style.background = '#007aff';
      activeBtn.style.color = 'white';
      activeBtn.style.borderColor = '#007aff';
    }

    this._updateExportPreview();
  },

  /**
   * 全选/全不选字段
   */
  _toggleAllExportFields(selectAll) {
    document.querySelectorAll('.custom-export-field-cb').forEach(cb => {
      cb.checked = selectAll;
    });
    this._updateExportPreview();
  },

  /**
   * 获取当前选中的字段和分隔符
   */
  _getCustomExportConfig() {
    // 选中的字段
    const selectedKeys = [];
    document.querySelectorAll('.custom-export-field-cb:checked').forEach(cb => {
      selectedKeys.push(cb.value);
    });

    // 分隔符
    const sepKey = document.querySelector('input[name="customExportSep"]:checked')?.value || 'space';
    const separators = this._exportSeparators();
    const sep = separators.find(s => s.key === sepKey)?.value || ' ';

    return { selectedKeys, sep };
  },

  /**
   * 构建自定义导出文本
   */
  _buildCustomExportText(accounts, selectedKeys, sep) {
    if (!selectedKeys || selectedKeys.length === 0) return '（请至少选择一个导出字段）';

    const fields = this._exportFieldDefs();
    const selectedFields = selectedKeys.map(k => fields.find(f => f.key === k)).filter(Boolean);

    return accounts.map(acc => {
      return selectedFields.map(f => f.fn(acc)).join(sep);
    }).join('\n');
  },

  /**
   * 更新预览
   */
  _updateExportPreview() {
    const previewEl = document.getElementById('customExportPreview');
    if (!previewEl || !this._customExportAccounts) return;

    const { selectedKeys, sep } = this._getCustomExportConfig();
    // 只预览前 3 条
    const previewAccounts = this._customExportAccounts.slice(0, 3);
    const text = this._buildCustomExportText(previewAccounts, selectedKeys, sep);

    const total = this._customExportAccounts.length;
    previewEl.textContent = text + (total > 3 ? `\n... 共 ${total} 条` : '');
  },

  /**
   * 执行自定义导出
   * @param {'clipboard'|'file'} target - 导出目标
   */
  async _doCustomExport(target) {
    // 在弹窗关闭前先读取复选框状态
    const shouldDeleteAfter = !!document.getElementById('customExportDeleteAfter')?.checked;
    const accounts = this._customExportAccounts;
    if (!accounts || accounts.length === 0) {
      showCustomAlert('没有可导出的账号', 'warning');
      return;
    }

    const { selectedKeys, sep } = this._getCustomExportConfig();
    if (selectedKeys.length === 0) {
      showCustomAlert('请至少选择一个导出字段', 'warning');
      return;
    }

    // 勾选了删除时检查空密码账号
    if (shouldDeleteAfter) {
      const emptyPwdAccounts = accounts.filter(a => !a.password || !a.password.trim());
      if (emptyPwdAccounts.length > 0) {
        const emptyEmails = emptyPwdAccounts.slice(0, 10).map(a => a.email).join('\n');
        const moreNote = emptyPwdAccounts.length > 10 ? `\n... 等共 ${emptyPwdAccounts.length} 个` : '';
        // 检测空密码账号有哪些可用数据
        const availableFields = [];
        if (emptyPwdAccounts.some(a => a.idToken)) availableFields.push('Token');
        if (emptyPwdAccounts.some(a => a.apiKey)) availableFields.push('apiKey');
        if (emptyPwdAccounts.some(a => a.refreshToken)) availableFields.push('refreshToken');
        const fieldTip = availableFields.length > 0
          ? `这些账号仍有可用数据：${availableFields.join('、')}，建议先用「自定义导出」选择这些字段导出后再删除。`
          : '这些账号没有密码也没有 Token 等可用凭证。';
        const confirmed = await showCustomConfirm({
          title: '存在空密码账号',
          message: `${emptyPwdAccounts.length} 个账号密码为空，删除后将无法恢复！`,
          subMessage: `空密码账号：\n${emptyEmails}${moreNote}\n\n${fieldTip}\n\n确定仍要继续导出并删除吗？`,
          confirmText: '仍然继续',
          type: 'danger'
        });
        if (!confirmed) return;
      }
    }

    // 如果用户选了 apiKey 字段，导出前按需补齐
    if (selectedKeys.includes('apiKey')) {
      await this.ensureApiKeys(accounts);
    }

    const text = this._buildCustomExportText(accounts, selectedKeys, sep);

    if (target === 'clipboard') {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          // 降级方案
          const textarea = document.createElement('textarea');
          textarea.value = text;
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          textarea.select();
          document.execCommand('copy');
          document.body.removeChild(textarea);
        }
        showToast(`已复制 ${accounts.length} 个账号到剪贴板`, 'success');
        document.getElementById('customExportOverlay')?.remove();
        await this._deleteAfterExportIfNeeded(accounts, shouldDeleteAfter);
      } catch (e) {
        console.error('[自定义导出] 复制失败:', e);
        showCustomAlert('复制到剪贴板失败: ' + e.message, 'error');
      }
    } else {
      // 保存到文件
      try {
        const timestamp = Date.now();
        const saveResult = await window.ipcRenderer.invoke('save-file-dialog', {
          title: '自定义导出账号',
          defaultPath: `account_custom_${timestamp}.txt`,
          filters: [
            { name: '文本文件', extensions: ['txt'] },
            { name: 'CSV 文件', extensions: ['csv'] },
            { name: '所有文件', extensions: ['*'] }
          ],
          content: text
        });
        if (saveResult.success) {
          showToast(`成功导出 ${accounts.length} 个账号`, 'success');
          document.getElementById('customExportOverlay')?.remove();
          await this._deleteAfterExportIfNeeded(accounts, shouldDeleteAfter);
        } else if (!saveResult.cancelled) {
          throw new Error(saveResult.error || '保存失败');
        }
      } catch (e) {
        console.error('[自定义导出] 保存失败:', e);
        showCustomAlert('导出失败: ' + e.message, 'error');
      }
    }
  },

  /**
   * 导出后删除：如果勾选了"导出后删除"，则批量删除已导出的账号
   */
  async _deleteAfterExportIfNeeded(accounts, shouldDelete) {
    if (!shouldDelete) return;
    if (!accounts || accounts.length === 0) return;

    let successCount = 0;
    let failCount = 0;
    for (const acc of accounts) {
      try {
        const result = await window.ipcRenderer.invoke('delete-account', acc.id);
        if (result.success) {
          successCount++;
        } else {
          failCount++;
        }
      } catch (e) {
        console.error('[导出后删除] 删除失败:', acc.email, e);
        failCount++;
      }
    }

    // 刷新列表
    await this.loadAccounts();
    this.autoSyncToPlugin();

    if (failCount === 0) {
      showToast(`已删除 ${successCount} 个已导出的账号`, 'success');
    } else {
      showToast(`删除完成：成功 ${successCount}，失败 ${failCount}`, 'warning');
    }
  },

  // ======================== 条件导出功能 ========================

  /**
   * 显示条件导出弹窗：按额度、时间等条件筛选账号后导出
   */
  async showConditionalExportDialog() {
    try {
      // 获取所有账号
      const result = await window.ipcRenderer.invoke('get-accounts');
      if (!result.success || !result.accounts || result.accounts.length === 0) {
        showCustomAlert('没有可导出的账号', 'warning');
        return;
      }
      const allAccounts = result.accounts;

      // 收集所有分组
      const groupSet = new Set();
      allAccounts.forEach(a => groupSet.add(a.group || '默认分组'));
      const groups = Array.from(groupSet).sort();

      const overlay = document.createElement('div');
      overlay.id = 'conditionalExportOverlay';
      overlay.className = 'modal-overlay active';
      overlay.style.zIndex = '10000';
      overlay.innerHTML = `
        <div class="modal-dialog modern-modal" style="width: 640px; max-width: 92vw; max-height: 88vh; display: flex; flex-direction: column;" onclick="event.stopPropagation()">
          <div class="modern-modal-header" style="flex-shrink: 0;">
            <h3 class="modal-title">
              <i data-lucide="filter" style="width: 18px; height: 18px;"></i>
              条件导出
            </h3>
            <button class="modal-close-btn" onclick="document.getElementById('conditionalExportOverlay').remove()">
              <i data-lucide="x" style="width: 16px; height: 16px;"></i>
            </button>
          </div>
          <div class="modern-modal-body" style="flex: 1; overflow-y: auto; padding: 16px 20px;">
            <!-- 总账号数 -->
            <div style="margin-bottom: 14px; padding: 8px 12px; background: rgba(0, 122, 255, 0.06); border: 1px solid rgba(0, 122, 255, 0.15); border-radius: 8px; font-size: 12px; color: var(--text-main, #1d1d1f);">
              账号总数：<b>${allAccounts.length}</b> 个，设置筛选条件后点击导出
            </div>

            <!-- 额度筛选 -->
            <div style="margin-bottom: 16px;">
              <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">额度筛选</label>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                <div style="display: flex; flex-direction: column; gap: 4px;">
                  <span style="font-size: 11px; color: #86868b;">日额度范围（%）</span>
                  <div style="display: flex; align-items: center; gap: 4px;">
                    <input type="number" id="condDailyMin" min="0" max="100" value="" placeholder="最低"
                      onchange="AccountManager._updateConditionalPreview()"
                      style="width: 60px; padding: 5px 8px; border: 1px solid var(--border, #e5e5ea); border-radius: 6px; font-size: 12px; text-align: center;">
                    <span style="color: #86868b;">~</span>
                    <input type="number" id="condDailyMax" min="0" max="100" value="" placeholder="最高"
                      onchange="AccountManager._updateConditionalPreview()"
                      style="width: 60px; padding: 5px 8px; border: 1px solid var(--border, #e5e5ea); border-radius: 6px; font-size: 12px; text-align: center;">
                    <span style="font-size: 11px; color: #86868b;">%</span>
                  </div>
                </div>
                <div style="display: flex; flex-direction: column; gap: 4px;">
                  <span style="font-size: 11px; color: #86868b;">周额度范围（%）</span>
                  <div style="display: flex; align-items: center; gap: 4px;">
                    <input type="number" id="condWeeklyMin" min="0" max="100" value="" placeholder="最低"
                      onchange="AccountManager._updateConditionalPreview()"
                      style="width: 60px; padding: 5px 8px; border: 1px solid var(--border, #e5e5ea); border-radius: 6px; font-size: 12px; text-align: center;">
                    <span style="color: #86868b;">~</span>
                    <input type="number" id="condWeeklyMax" min="0" max="100" value="" placeholder="最高"
                      onchange="AccountManager._updateConditionalPreview()"
                      style="width: 60px; padding: 5px 8px; border: 1px solid var(--border, #e5e5ea); border-radius: 6px; font-size: 12px; text-align: center;">
                    <span style="font-size: 11px; color: #86868b;">%</span>
                  </div>
                </div>
              </div>
              <!-- 快捷预设 -->
              <div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px;">
                <button class="cond-preset-btn" onclick="AccountManager._applyCondPreset('full')"
                  style="padding: 4px 10px; font-size: 11px; border-radius: 12px; border: 1px solid var(--border, #e5e5ea); background: var(--glass-bg, rgba(255,255,255,0.65)); color: var(--text-main, #1d1d1f); cursor: pointer;">满额度（100%）</button>
                <button class="cond-preset-btn" onclick="AccountManager._applyCondPreset('high')"
                  style="padding: 4px 10px; font-size: 11px; border-radius: 12px; border: 1px solid var(--border, #e5e5ea); background: var(--glass-bg, rgba(255,255,255,0.65)); color: var(--text-main, #1d1d1f); cursor: pointer;">高额度（≥80%）</button>
                <button class="cond-preset-btn" onclick="AccountManager._applyCondPreset('low')"
                  style="padding: 4px 10px; font-size: 11px; border-radius: 12px; border: 1px solid var(--border, #e5e5ea); background: var(--glass-bg, rgba(255,255,255,0.65)); color: var(--text-main, #1d1d1f); cursor: pointer;">低额度（≤20%）</button>
                <button class="cond-preset-btn" onclick="AccountManager._applyCondPreset('empty')"
                  style="padding: 4px 10px; font-size: 11px; border-radius: 12px; border: 1px solid var(--border, #e5e5ea); background: var(--glass-bg, rgba(255,255,255,0.65)); color: var(--text-main, #1d1d1f); cursor: pointer;">已耗尽（0%）</button>
                <button class="cond-preset-btn" onclick="AccountManager._applyCondPreset('clear')"
                  style="padding: 4px 10px; font-size: 11px; border-radius: 12px; border: 1px solid #ff3b30; background: transparent; color: #ff3b30; cursor: pointer;">清除条件</button>
              </div>
            </div>

            <!-- 时间筛选 -->
            <div style="margin-bottom: 16px;">
              <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">时间筛选</label>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px;">
                <div style="display: flex; flex-direction: column; gap: 4px;">
                  <span style="font-size: 11px; color: #86868b;">创建于 N 天前（之前）</span>
                  <input type="number" id="condCreatedBefore" min="0" value="" placeholder="如：7 = 7天前创建的"
                    onchange="AccountManager._updateConditionalPreview()"
                    style="padding: 5px 8px; border: 1px solid var(--border, #e5e5ea); border-radius: 6px; font-size: 12px;">
                </div>
                <div style="display: flex; flex-direction: column; gap: 4px;">
                  <span style="font-size: 11px; color: #86868b;">创建于 N 天内（之内）</span>
                  <input type="number" id="condCreatedWithin" min="0" value="" placeholder="如：3 = 最近3天创建的"
                    onchange="AccountManager._updateConditionalPreview()"
                    style="padding: 5px 8px; border: 1px solid var(--border, #e5e5ea); border-radius: 6px; font-size: 12px;">
                </div>
              </div>
            </div>

            <!-- 套餐类型筛选 -->
            <div style="margin-bottom: 16px;">
              <label style="display: block; font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f); margin-bottom: 8px;">其他条件</label>
              <div style="display: flex; flex-wrap: wrap; gap: 8px; align-items: center;">
                <div style="display: flex; align-items: center; gap: 4px;">
                  <span style="font-size: 11px; color: #86868b;">套餐类型：</span>
                  <select id="condAccountType" onchange="AccountManager._updateConditionalPreview()"
                    style="padding: 4px 8px; border: 1px solid var(--border, #e5e5ea); border-radius: 6px; font-size: 12px; background: var(--glass-bg, rgba(255,255,255,0.65));">
                    <option value="">全部</option>
                    <option value="pro_trial">Pro Trial</option>
                    <option value="pro">Pro</option>
                    <option value="free">Free</option>
                    <option value="enterprise">Enterprise</option>
                  </select>
                </div>
                <div style="display: flex; align-items: center; gap: 4px;">
                  <span style="font-size: 11px; color: #86868b;">分组：</span>
                  <select id="condAccountGroup" onchange="AccountManager._updateConditionalPreview()"
                    style="padding: 4px 8px; border: 1px solid var(--border, #e5e5ea); border-radius: 6px; font-size: 12px; background: var(--glass-bg, rgba(255,255,255,0.65));">
                    <option value="">全部</option>
                    ${groups.map(g => `<option value="${g}">${g}</option>`).join('')}
                  </select>
                </div>
                <label style="display: flex; align-items: center; gap: 4px; cursor: pointer; font-size: 12px;">
                  <input type="checkbox" id="condFrozenOnly" onchange="AccountManager._updateConditionalPreview()" style="accent-color: #007aff;">
                  <span>仅冻结账号</span>
                </label>
                <label style="display: flex; align-items: center; gap: 4px; cursor: pointer; font-size: 12px;">
                  <input type="checkbox" id="condExcludeNoQuota" onchange="AccountManager._updateConditionalPreview()" style="accent-color: #007aff;">
                  <span>排除未查过额度</span>
                </label>
              </div>
            </div>

            <!-- 筛选结果 -->
            <div style="padding: 10px 14px; background: var(--code-bg, #f5f5f7); border-radius: 8px; border: 1px solid var(--border, #e5e5ea);">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="font-size: 13px; font-weight: 600; color: var(--text-main, #1d1d1f);">匹配结果</span>
                <span id="condMatchCount" style="font-size: 13px; font-weight: 700; color: #007aff;">-</span>
              </div>
              <div id="condMatchPreview" style="margin-top: 6px; font-size: 11px; color: #86868b; max-height: 80px; overflow-y: auto; white-space: pre; overflow-x: auto;"></div>
            </div>
          </div>
          <div class="modern-modal-footer" style="flex-shrink: 0; display: flex; gap: 8px; justify-content: flex-end; align-items: center; flex-wrap: nowrap;">
            <label style="display: flex; align-items: center; gap: 4px; margin-right: auto; cursor: pointer; font-size: 12px; color: #ff3b30; user-select: none; white-space: nowrap;">
              <input type="checkbox" id="condExportDeleteAfter" style="accent-color: #ff3b30; width: 13px; height: 13px;">
              <span>导出后删除</span>
            </label>
            <button class="btn btn-secondary" style="white-space: nowrap;" onclick="document.getElementById('conditionalExportOverlay').remove()">取消</button>
            <button class="btn btn-secondary" style="white-space: nowrap;" onclick="AccountManager._doConditionalExport('select')">
              <i data-lucide="check-square" style="width: 14px; height: 14px;"></i> 勾选到列表
            </button>
            <button class="btn btn-secondary" style="white-space: nowrap;" onclick="AccountManager._doConditionalExport('clipboard')">
              <i data-lucide="clipboard-copy" style="width: 14px; height: 14px;"></i> 复制到剪贴板
            </button>
            <button class="btn btn-primary" style="white-space: nowrap;" onclick="AccountManager._doConditionalExport('file')">
              <i data-lucide="download" style="width: 14px; height: 14px;"></i> 保存到文件
            </button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);

      // 缓存全部账号供筛选用
      this._condAllAccounts = allAccounts;
      this._condFilteredAccounts = [];

      // 初始化 Lucide 图标
      if (window.lucide) window.lucide.createIcons();

      // 初始预览
      this._updateConditionalPreview();
    } catch (error) {
      console.error('[条件导出] 弹窗打开失败:', error);
      showCustomAlert('条件导出失败: ' + error.message, 'error');
    }
  },

  /**
   * 条件预设快捷按钮
   */
  _applyCondPreset(preset) {
    const dailyMin = document.getElementById('condDailyMin');
    const dailyMax = document.getElementById('condDailyMax');
    const weeklyMin = document.getElementById('condWeeklyMin');
    const weeklyMax = document.getElementById('condWeeklyMax');
    const createdBefore = document.getElementById('condCreatedBefore');
    const createdWithin = document.getElementById('condCreatedWithin');

    // 清除所有输入
    [dailyMin, dailyMax, weeklyMin, weeklyMax, createdBefore, createdWithin].forEach(el => { if (el) el.value = ''; });
    const typeSelect = document.getElementById('condAccountType');
    const groupSelect = document.getElementById('condAccountGroup');
    const frozenOnly = document.getElementById('condFrozenOnly');
    const excludeNoQuota = document.getElementById('condExcludeNoQuota');
    if (typeSelect) typeSelect.value = '';
    if (groupSelect) groupSelect.value = '';
    if (frozenOnly) frozenOnly.checked = false;
    if (excludeNoQuota) excludeNoQuota.checked = false;

    switch (preset) {
      case 'full':
        if (dailyMin) dailyMin.value = '100';
        if (dailyMax) dailyMax.value = '100';
        if (weeklyMin) weeklyMin.value = '100';
        if (weeklyMax) weeklyMax.value = '100';
        if (excludeNoQuota) excludeNoQuota.checked = true;
        break;
      case 'high':
        if (dailyMin) dailyMin.value = '80';
        if (weeklyMin) weeklyMin.value = '80';
        if (excludeNoQuota) excludeNoQuota.checked = true;
        break;
      case 'low':
        if (dailyMax) dailyMax.value = '20';
        if (weeklyMax) weeklyMax.value = '20';
        if (excludeNoQuota) excludeNoQuota.checked = true;
        break;
      case 'empty':
        if (dailyMax) dailyMax.value = '0';
        if (weeklyMax) weeklyMax.value = '0';
        if (excludeNoQuota) excludeNoQuota.checked = true;
        break;
      case 'clear':
        // 已经在上面清除了
        break;
    }
    this._updateConditionalPreview();
  },

  /**
   * 获取条件导出筛选条件
   */
  _getCondFilterConfig() {
    const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
    const c = (id) => { const el = document.getElementById(id); return el ? el.checked : false; };
    return {
      dailyMin: v('condDailyMin') !== '' ? Number(v('condDailyMin')) : null,
      dailyMax: v('condDailyMax') !== '' ? Number(v('condDailyMax')) : null,
      weeklyMin: v('condWeeklyMin') !== '' ? Number(v('condWeeklyMin')) : null,
      weeklyMax: v('condWeeklyMax') !== '' ? Number(v('condWeeklyMax')) : null,
      createdBefore: v('condCreatedBefore') !== '' ? Number(v('condCreatedBefore')) : null,
      createdWithin: v('condCreatedWithin') !== '' ? Number(v('condCreatedWithin')) : null,
      accountType: v('condAccountType'),
      accountGroup: v('condAccountGroup'),
      frozenOnly: c('condFrozenOnly'),
      excludeNoQuota: c('condExcludeNoQuota'),
    };
  },

  /**
   * 按条件筛选账号
   */
  _filterAccountsByCondition(accounts, cfg) {
    const now = Date.now();
    return accounts.filter(acc => {
      const daily = acc.dailyQuotaRemainingPercent;
      const weekly = acc.weeklyQuotaRemainingPercent;
      const hasQuota = (daily !== undefined && daily !== null) || (weekly !== undefined && weekly !== null);

      // 排除未查过额度的账号
      if (cfg.excludeNoQuota && !hasQuota) return false;

      // 日额度范围
      if (cfg.dailyMin !== null) {
        if (daily === undefined || daily === null || daily < cfg.dailyMin) return false;
      }
      if (cfg.dailyMax !== null) {
        if (daily === undefined || daily === null || daily > cfg.dailyMax) return false;
      }

      // 周额度范围
      if (cfg.weeklyMin !== null) {
        if (weekly === undefined || weekly === null || weekly < cfg.weeklyMin) return false;
      }
      if (cfg.weeklyMax !== null) {
        if (weekly === undefined || weekly === null || weekly > cfg.weeklyMax) return false;
      }

      // 创建时间：N 天前创建的（createdAt 早于 N 天前）
      if (cfg.createdBefore !== null) {
        const threshold = now - cfg.createdBefore * 24 * 60 * 60 * 1000;
        if (!acc.createdAt || new Date(acc.createdAt).getTime() > threshold) return false;
      }

      // 创建时间：最近 N 天内创建的
      if (cfg.createdWithin !== null) {
        const threshold = now - cfg.createdWithin * 24 * 60 * 60 * 1000;
        if (!acc.createdAt || new Date(acc.createdAt).getTime() < threshold) return false;
      }

      // 套餐类型
      if (cfg.accountType) {
        const t = (acc.type || '').toLowerCase();
        if (!t.includes(cfg.accountType.toLowerCase())) return false;
      }

      // 分组
      if (cfg.accountGroup) {
        const g = acc.group || '默认分组';
        if (g !== cfg.accountGroup) return false;
      }

      // 仅冻结账号
      if (cfg.frozenOnly && !acc.manualFrozen) return false;

      return true;
    });
  },

  /**
   * 更新条件导出预览
   */
  _updateConditionalPreview() {
    const cfg = this._getCondFilterConfig();
    const filtered = this._filterAccountsByCondition(this._condAllAccounts || [], cfg);
    this._condFilteredAccounts = filtered;

    const countEl = document.getElementById('condMatchCount');
    const previewEl = document.getElementById('condMatchPreview');
    if (countEl) {
      countEl.textContent = `${filtered.length} / ${(this._condAllAccounts || []).length} 个账号`;
      countEl.style.color = filtered.length > 0 ? '#007aff' : '#ff3b30';
    }
    if (previewEl) {
      if (filtered.length === 0) {
        previewEl.textContent = '没有匹配的账号，请调整筛选条件';
      } else {
        const preview = filtered.slice(0, 5).map(a => {
          const d = a.dailyQuotaRemainingPercent;
          const w = a.weeklyQuotaRemainingPercent;
          const qStr = (d !== undefined && d !== null) ? `日${d}% 周${w ?? '-'}%` : '未查额度';
          return `${a.email || '未知'} (${qStr})`;
        }).join('\n');
        previewEl.textContent = preview + (filtered.length > 5 ? `\n... 共 ${filtered.length} 个` : '');
      }
    }
  },

  /**
   * 执行条件导出
   * @param {'clipboard'|'file'|'select'} target
   */
  async _doConditionalExport(target) {
    // 在弹窗关闭前先读取复选框状态
    const shouldDeleteAfter = !!document.getElementById('condExportDeleteAfter')?.checked;
    const accounts = this._condFilteredAccounts;
    if (!accounts || accounts.length === 0) {
      showCustomAlert('没有匹配的账号，请调整筛选条件', 'warning');
      return;
    }

    // 检查空密码账号
    const emptyPwdAccounts = accounts.filter(a => !a.password || !a.password.trim());
    if (emptyPwdAccounts.length > 0) {
      const emptyEmails = emptyPwdAccounts.slice(0, 10).map(a => a.email).join('\n');
      const moreNote = emptyPwdAccounts.length > 10 ? `\n... 等共 ${emptyPwdAccounts.length} 个` : '';
      // 检测空密码账号有哪些可用数据
      const availableFields = [];
      if (emptyPwdAccounts.some(a => a.idToken)) availableFields.push('Token');
      if (emptyPwdAccounts.some(a => a.apiKey)) availableFields.push('apiKey');
      if (emptyPwdAccounts.some(a => a.refreshToken)) availableFields.push('refreshToken');
      const fieldTip = availableFields.length > 0
        ? `这些账号仍有可用数据：${availableFields.join('、')}，建议用「自定义导出」选择这些字段导出。`
        : '这些账号没有密码也没有 Token 等可用凭证。';
      if (shouldDeleteAfter) {
        const confirmed = await showCustomConfirm({
          title: '存在空密码账号',
          message: `${emptyPwdAccounts.length} 个账号密码为空，当前格式仅导出邮箱+密码，删除后将无法恢复！`,
          subMessage: `空密码账号：\n${emptyEmails}${moreNote}\n\n${fieldTip}\n\n确定仍要继续导出并删除吗？`,
          confirmText: '仍然继续',
          type: 'danger'
        });
        if (!confirmed) return;
      } else {
        showToast(`注意：${emptyPwdAccounts.length} 个账号密码为空，导出内容可能不完整`, 'warning');
      }
    }

    // 勾选到列表模式：选中匹配的账号复选框，关闭弹窗
    if (target === 'select') {
      const matchIds = new Set(accounts.map(a => a.id));
      document.querySelectorAll('.account-checkbox').forEach(cb => {
        const cbId = cb.getAttribute('data-account-id');
        cb.checked = matchIds.has(cbId);
      });
      this.updateSelectAllState();
      document.getElementById('conditionalExportOverlay')?.remove();
      showToast(`已勾选 ${accounts.length} 个匹配账号`, 'success');
      return;
    }

    // 导出文本（邮箱 密码，空格隔开）
    const text = accounts.map(a => `${a.email || ''} ${a.password || ''}`).join('\n');

    if (target === 'clipboard') {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
        } else {
          const textarea = document.createElement('textarea');
          textarea.value = text;
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          textarea.select();
          document.execCommand('copy');
          document.body.removeChild(textarea);
        }
        showToast(`已复制 ${accounts.length} 个账号到剪贴板`, 'success');
        document.getElementById('conditionalExportOverlay')?.remove();
        await this._condDeleteAfterExportIfNeeded(accounts, shouldDeleteAfter);
      } catch (e) {
        console.error('[条件导出] 复制失败:', e);
        showCustomAlert('复制到剪贴板失败: ' + e.message, 'error');
      }
    } else {
      try {
        const timestamp = Date.now();
        const saveResult = await window.ipcRenderer.invoke('save-file-dialog', {
          title: '条件导出账号',
          defaultPath: `account_filtered_${timestamp}.txt`,
          filters: [
            { name: '文本文件', extensions: ['txt'] },
            { name: 'CSV 文件', extensions: ['csv'] },
            { name: '所有文件', extensions: ['*'] }
          ],
          content: text
        });
        if (saveResult.success) {
          showToast(`成功导出 ${accounts.length} 个账号`, 'success');
          document.getElementById('conditionalExportOverlay')?.remove();
          await this._condDeleteAfterExportIfNeeded(accounts, shouldDeleteAfter);
        } else if (!saveResult.cancelled) {
          throw new Error(saveResult.error || '保存失败');
        }
      } catch (e) {
        console.error('[条件导出] 保存失败:', e);
        showCustomAlert('导出失败: ' + e.message, 'error');
      }
    }
  },

  /**
   * 条件导出的导出后删除
   */
  async _condDeleteAfterExportIfNeeded(accounts, shouldDelete) {
    if (!shouldDelete) return;
    if (!accounts || accounts.length === 0) return;

    let successCount = 0;
    let failCount = 0;
    for (const acc of accounts) {
      try {
        const result = await window.ipcRenderer.invoke('delete-account', acc.id);
        if (result.success) successCount++;
        else failCount++;
      } catch (e) {
        console.error('[条件导出-删除] 删除失败:', acc.email, e);
        failCount++;
      }
    }
    await this.loadAccounts();
    this.autoSyncToPlugin();
    if (failCount === 0) {
      showToast(`已删除 ${successCount} 个已导出的账号`, 'success');
    } else {
      showToast(`删除完成：成功 ${successCount}，失败 ${failCount}`, 'warning');
    }
  },

  /**
   * 按分组导出账号 - 弹窗选择分组
   */
  async exportAccountsByGroup() {
    // 获取分组列表
    let groups = ['默认分组'];
    try {
      const result = await window.ipcRenderer.invoke('get-account-groups');
      if (result.success && Array.isArray(result.groups)) {
        // 只添加非空且非"默认分组"的分组
        const validGroups = result.groups.filter(g => g && g.trim() && g !== '默认分组');
        if (validGroups.length > 0) {
          groups = ['默认分组', ...validGroups];
        }
      }
    } catch (e) {
      console.warn('[按分组导出] 获取分组列表失败:', e.message);
    }

    console.log('[按分组导出] 可用分组:', groups);

    // 所有选项（包含"全部"）
    const allOptions = ['全部', ...groups];

    // 生成自定义下拉选项 HTML
    const groupOptionsHtml = allOptions.map((g, index) => {
      const safeG = escapeHtml(g);
      return `
      <div class="custom-select-option${index === 0 ? ' selected' : ''}" data-value="${safeG}" 
        onclick="AccountManager.selectExportGroup('${safeG}')"
        style="padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;${index === 0 ? ' background: rgba(0, 122, 255, 0.1);' : ''}"
        onmouseover="this.style.background='rgba(0, 122, 255, 0.1)'" 
        onmouseout="this.style.background='${index === 0 ? 'rgba(0, 122, 255, 0.1)' : 'transparent'}'">
        <i data-lucide="${g === '全部' ? 'layers' : 'folder'}" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
        ${safeG}
      </div>
    `;
    }).join('');

    // 创建选择分组弹窗
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay active';
    overlay.id = 'exportByGroupOverlay';

    const dialog = document.createElement('div');
    dialog.className = 'modal-dialog modern-modal';
    dialog.style.maxWidth = '400px';

    dialog.innerHTML = `
      <div class="modern-modal-header">
        <div class="modal-title-row">
          <i data-lucide="download" style="width: 24px; height: 24px; color: #007aff;"></i>
          <h3 class="modal-title">按分组导出账号</h3>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('exportByGroupOverlay').remove()">
          <i data-lucide="x" style="width: 20px; height: 20px;"></i>
        </button>
      </div>
      <div class="modern-modal-body">
        <div style="margin-bottom: 16px; position: relative;">
          <label style="display: block; font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">选择要导出的分组：</label>
          <!-- 自定义下拉菜单 -->
          <div class="custom-select-container" style="position: relative;">
            <div id="exportGroupTrigger" class="custom-select-trigger"
              style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; 
                     border: 1px solid #e5e5ea; border-radius: 8px; cursor: pointer;
                     background: rgba(255, 255, 255, 0.95); font-size: 13px;">
              <span id="exportGroupLabel">
                <i data-lucide="layers" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
                全部
              </span>
              <i data-lucide="chevron-down" style="width: 16px; height: 16px; color: #86868b;"></i>
            </div>
            <div id="exportGroupDropdown" class="custom-select-dropdown" 
              style="display: none; position: fixed; top: 0; left: 0; z-index: 10002;
                     background: #ffffff; border: 2px solid #007aff; border-radius: 8px; margin-top: 4px;
                     max-height: 200px; overflow-y: auto; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
                     min-width: 200px;">
              ${groupOptionsHtml}
            </div>
            <!-- 隐藏的input用于存储选中值 -->
            <input type="hidden" id="exportGroupSelect" value="全部">
          </div>
        </div>
      </div>
      <div class="modern-modal-footer">
        <button class="btn btn-secondary" onclick="document.getElementById('exportByGroupOverlay').remove()">
          <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          取消
        </button>
        <button class="btn btn-primary" id="confirmExportByGroupBtn">
          <i data-lucide="download" style="width: 16px; height: 16px;"></i>
          导出
        </button>
      </div>
    `;

    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 手动绑定下拉框触发器的点击事件
    const exportGroupTrigger = document.getElementById('exportGroupTrigger');
    if (exportGroupTrigger) {
      console.log('[分组导出] 找到触发器元素，绑定点击事件');
      exportGroupTrigger.addEventListener('click', (e) => {
        console.log('[分组导出] 触发器被点击');
        e.preventDefault();
        e.stopPropagation();
        this.toggleExportGroupDropdown();
      });
      // 添加鼠标指针样式确保可点击
      exportGroupTrigger.style.cursor = 'pointer';
      exportGroupTrigger.style.userSelect = 'none';
    } else {
      console.error('[分组导出] 未找到触发器元素 #exportGroupTrigger');
    }

    // 确定按钮事件
    document.getElementById('confirmExportByGroupBtn').onclick = async () => {
      const selectedGroup = document.getElementById('exportGroupSelect').value;
      overlay.remove();

      try {
        // 直接获取所有账号，按分组导出不需要勾选
        const result = await window.ipcRenderer.invoke('get-accounts');
        if (!result.success || !result.accounts) {
          showCustomAlert('获取账号列表失败', 'error');
          return;
        }

        const allAccounts = result.accounts.filter(acc => acc && acc.email);

        // 根据选择的分组筛选账号
        let accountsToExport = allAccounts;
        if (selectedGroup !== '全部') {
          accountsToExport = allAccounts.filter(acc => acc.group === selectedGroup || (!acc.group && selectedGroup === '默认分组'));
        }

        if (accountsToExport.length === 0) {
          showCustomAlert(`【${selectedGroup}】分组中没有账号可导出`, 'warning');
          return;
        }

        // 生成导出内容
        let content = accountsToExport.map((acc, index) => {
          return `账号 ${index + 1}:
邮箱: ${acc.email}
密码: ${acc.password || '-'}
分组: ${acc.group || '默认分组'}
类型: ${acc.type || '-'}
API密钥: ${acc.apiKey || '-'}
`;
        }).join('\n');

        // 保存文件
        const filename = selectedGroup === '全部' ? 'accounts_all.txt' : `accounts_${selectedGroup}.txt`;
        const saveResult = await window.ipcRenderer.invoke('save-file', {
          content: content,
          filename: filename,
          filters: [
            { name: '文本文件', extensions: ['txt'] },
            { name: '所有文件', extensions: ['*'] }
          ]
        });

        if (saveResult.success) {
          if (typeof showToast === 'function') {
            showToast(`已导出 ${accountsToExport.length} 个账号`, 'success');
          } else {
            showCustomAlert(`导出成功！共 ${accountsToExport.length} 个账号`, 'success');
          }
        } else if (saveResult.error !== '用户取消了保存操作') {
          showCustomAlert('导出失败: ' + saveResult.error, 'error');
        }
      } catch (e) {
        showCustomAlert('导出失败: ' + e.message, 'error');
      }
    };

    // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
    bindSafeOverlayClose(overlay, () => overlay.remove());
  },

  /**
   * 切换"按分组导出"下拉框显示/隐藏
   * 注意：由于弹窗可能有transform属性，会影响fixed定位，
   * 因此需要将下拉框移到body下面以确保正确显示
   */
  toggleExportGroupDropdown() {
    console.log('[分组导出] toggleExportGroupDropdown 被调用');
    let dropdown = document.getElementById('exportGroupDropdown');
    const trigger = document.getElementById('exportGroupTrigger');

    if (!trigger) {
      console.error('[分组导出] 缺少触发器元素');
      return;
    }

    // 如果下拉框还在弹窗内部，需要移到body下面
    if (dropdown && dropdown.parentElement && dropdown.parentElement.id !== 'body' && !dropdown.dataset.movedToBody) {
      // 克隆下拉框并移到body
      const clonedDropdown = dropdown.cloneNode(true);
      clonedDropdown.id = 'exportGroupDropdown';
      clonedDropdown.dataset.movedToBody = 'true';
      document.body.appendChild(clonedDropdown);
      // 隐藏原来的下拉框
      dropdown.style.display = 'none';
      dropdown.id = 'exportGroupDropdown_old';
      dropdown = clonedDropdown;

      // 重新绑定选项点击事件
      dropdown.querySelectorAll('.custom-select-option').forEach(opt => {
        opt.onclick = () => {
          this.selectExportGroup(opt.dataset.value);
        };
      });
      console.log('[分组导出] 下拉框已移到body下面');
    }

    // 获取新的下拉框引用（可能是移动后的）
    dropdown = document.getElementById('exportGroupDropdown');
    if (!dropdown) {
      console.error('[分组导出] 缺少下拉框元素');
      return;
    }

    const isVisible = dropdown.style.display === 'block';
    console.log('[分组导出] 当前是否可见:', isVisible);

    if (isVisible) {
      console.log('[分组导出] 隐藏下拉框');
      dropdown.style.display = 'none';
    } else {
      console.log('[分组导出] 显示下拉框');

      // 计算触发器的位置（fixed定位需要相对于视口）
      const triggerRect = trigger.getBoundingClientRect();

      // 设置下拉框位置（相对于视口）
      dropdown.style.position = 'fixed';
      dropdown.style.left = triggerRect.left + 'px';
      dropdown.style.top = (triggerRect.bottom + 4) + 'px';
      dropdown.style.width = triggerRect.width + 'px';
      dropdown.style.zIndex = '99999'; // 确保在最上层

      // 检查是否超出视口，如果是则调整位置
      const dropdownHeight = 200; // max-height
      const viewportHeight = window.innerHeight;

      if (triggerRect.bottom + 4 + dropdownHeight > viewportHeight) {
        // 如果下方空间不够，显示在上方
        dropdown.style.top = (triggerRect.top - dropdownHeight - 4) + 'px';
        console.log('[分组导出] 调整到上方显示');
      }

      dropdown.style.display = 'block';
      dropdown.style.opacity = '1';
      dropdown.style.visibility = 'visible';

      console.log('[分组导出] 下拉框已显示，位置:', {
        left: dropdown.style.left,
        top: dropdown.style.top,
        width: dropdown.style.width
      });

      // 点击其他区域关闭下拉框
      const closeHandler = (e) => {
        if (!e.target.closest('#exportGroupDropdown') &&
          !e.target.closest('#exportGroupTrigger')) {
          dropdown.style.display = 'none';
          document.removeEventListener('click', closeHandler);
        }
      };
      setTimeout(() => document.addEventListener('click', closeHandler), 10);
    }

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }
  },

  /**
   * 选择导出分组
   * @param {string} groupName - 分组名称
   */
  selectExportGroup(groupName) {
    // 更新隐藏input的值
    const hiddenInput = document.getElementById('exportGroupSelect');
    if (hiddenInput) hiddenInput.value = groupName;

    // 更新显示文本
    const labelEl = document.getElementById('exportGroupLabel');
    if (labelEl) {
      const iconName = groupName === '全部' ? 'layers' : 'folder';
      labelEl.innerHTML = `
        <i data-lucide="${iconName}" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
        ${groupName}
      `;
    }

    // 更新选中状态样式
    const dropdown = document.getElementById('exportGroupDropdown');
    if (dropdown) {
      dropdown.querySelectorAll('.custom-select-option').forEach(opt => {
        if (opt.dataset.value === groupName) {
          opt.classList.add('selected');
          opt.style.background = 'rgba(0, 122, 255, 0.1)';
        } else {
          opt.classList.remove('selected');
          opt.style.background = 'transparent';
        }
      });
      // 关闭下拉框
      dropdown.style.display = 'none';
    }

    // 刷新图标
    if (typeof lucide !== 'undefined') lucide.createIcons();
  },

  // ==================== 通用分组选择器 ====================
  // 给「手动添加」「导入账号」共用的分组下拉菜单 + 新建分组按钮
  // 注意：批量粘贴弹窗仍走它自己的 selectBatchPasteGroup / toggleBatchPasteGroupDropdown，不动

  /**
   * 在指定容器中渲染一个通用分组选择器
   * @param {string} containerId - 占位容器的 DOM id
   * @param {string} prefix - 选择器内部 id 的前缀（如 'manual'、'import'）
   * @param {object} [options]
   * @param {boolean} [options.withAddButton=true] - 是否显示 + 新建分组按钮
   * @param {string} [options.currentGroup] - 默认选中的分组（不在列表中则回退到第一个）
   */
  async _renderGroupSelectorInto(containerId, prefix, options = {}) {
    const { withAddButton = true, currentGroup } = options;
    const container = document.getElementById(containerId);
    if (!container) return;

    // 拉取分组列表（失败兜底为「默认分组」）
    let groups = ['默认分组'];
    try {
      const result = await window.ipcRenderer.invoke('get-account-groups');
      if (result && result.success && Array.isArray(result.groups) && result.groups.length > 0) {
        groups = result.groups;
      }
    } catch (e) {
      console.warn(`[分组选择器:${prefix}] 获取分组列表失败:`, e.message);
    }

    container.innerHTML = this._buildGroupSelectorHtml(prefix, groups, currentGroup, withAddButton);

    // 渲染图标（限定到当前容器，避免全量扫描）
    if (typeof lucide !== 'undefined' && typeof initIcons === 'function') {
      initIcons(container);
    } else if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }
  },

  /**
   * 构建分组选择器的 HTML 片段（不直接写 DOM，便于测试和复用）
   * @param {string} prefix
   * @param {string[]} groups
   * @param {string} [currentGroup]
   * @param {boolean} [withAddButton]
   * @returns {string}
   */
  _buildGroupSelectorHtml(prefix, groups, currentGroup, withAddButton = true) {
    const safeSelected = currentGroup && groups.includes(currentGroup) ? currentGroup : groups[0];

    const optionsHtml = groups.map(g => {
      const isSelected = g === safeSelected;
      const safeG = escapeHtml(g);
      const jsG = String(g).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      return `
        <div class="custom-select-option${isSelected ? ' selected' : ''}" data-value="${safeG}"
          onclick="AccountManager._selectGroup('${prefix}', '${jsG}')"
          style="padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;${isSelected ? ' background: rgba(0, 122, 255, 0.1);' : ''}"
          onmouseover="this.style.background='rgba(0, 122, 255, 0.1)'"
          onmouseout="this.style.background='${isSelected ? 'rgba(0, 122, 255, 0.1)' : 'transparent'}'">
          <i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
          ${safeG}
        </div>
      `;
    }).join('');

    const addBtnHtml = withAddButton ? `
      <button type="button" onclick="AccountManager._handleAddGroupFromSelector('${prefix}')"
        style="padding: 10px 16px; border: 1px solid #007aff; border-radius: 8px; background: transparent; color: #007aff; font-size: 13px; cursor: pointer; white-space: nowrap;" title="新建分组">
        <i data-lucide="plus" style="width: 14px; height: 14px;"></i>
      </button>
    ` : '';

    return `
      <div style="display: flex; gap: 8px; align-items: center;">
        <div class="custom-select-container" style="position: relative; flex: 1;">
          <div id="${prefix}GroupTrigger" class="custom-select-trigger"
            onclick="AccountManager._toggleGroupDropdown('${prefix}')"
            style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px;
                   border: 1px solid #e5e5ea; border-radius: 8px; cursor: pointer;
                   background: rgba(255, 255, 255, 0.95); font-size: 13px;">
            <span id="${prefix}GroupLabel">
              <i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>
              ${escapeHtml(safeSelected)}
            </span>
            <i data-lucide="chevron-down" style="width: 16px; height: 16px; color: #86868b;"></i>
          </div>
          <div id="${prefix}GroupDropdown" class="custom-select-dropdown"
            style="display: none; position: absolute; top: 100%; left: 0; right: 0; z-index: 1000;
                   background: rgba(255, 255, 255, 0.95); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
                   border: 1px solid #e5e5ea; border-radius: 8px; margin-top: 4px;
                   max-height: 200px; overflow-y: auto; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);">
            ${optionsHtml}
          </div>
          <input type="hidden" id="${prefix}GroupSelect" value="${escapeHtml(safeSelected)}">
        </div>
        ${addBtnHtml}
      </div>
    `;
  },

  /**
   * 通用：切换指定 prefix 分组下拉菜单的显示/隐藏
   * @param {string} prefix
   */
  _toggleGroupDropdown(prefix) {
    const dropdown = document.getElementById(`${prefix}GroupDropdown`);
    if (!dropdown) return;
    const isVisible = dropdown.style.display === 'block';
    dropdown.style.display = isVisible ? 'none' : 'block';
    if (!isVisible) {
      // 点击外部区域关闭下拉
      const closeHandler = (e) => {
        if (!e.target.closest('.custom-select-container')) {
          dropdown.style.display = 'none';
          document.removeEventListener('click', closeHandler);
        }
      };
      setTimeout(() => document.addEventListener('click', closeHandler), 10);
    }
  },

  /**
   * 通用：在指定 prefix 的分组选择器里选中某个分组
   * @param {string} prefix
   * @param {string} groupName
   */
  _selectGroup(prefix, groupName) {
    const hiddenInput = document.getElementById(`${prefix}GroupSelect`);
    if (hiddenInput) hiddenInput.value = groupName;

    const label = document.getElementById(`${prefix}GroupLabel`);
    if (label) {
      label.innerHTML = `<i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>${escapeHtml(groupName)}`;
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    const options = document.querySelectorAll(`#${prefix}GroupDropdown .custom-select-option`);
    options.forEach(opt => {
      if (opt.dataset.value === groupName) {
        opt.classList.add('selected');
        opt.style.background = 'rgba(0, 122, 255, 0.1)';
      } else {
        opt.classList.remove('selected');
        opt.style.background = 'transparent';
      }
    });

    const dropdown = document.getElementById(`${prefix}GroupDropdown`);
    if (dropdown) dropdown.style.display = 'none';
  },

  /**
   * 通用：从分组选择器旁的 + 按钮触发「新建分组」输入弹窗，
   * 创建成功后把新分组追加到当前下拉并选中
   * @param {string} prefix
   */
  _handleAddGroupFromSelector(prefix) {
    this._showCreateGroupInputModal(async (newGroupName) => {
      const dropdown = document.getElementById(`${prefix}GroupDropdown`);
      if (dropdown) {
        const newOption = document.createElement('div');
        newOption.className = 'custom-select-option';
        newOption.dataset.value = newGroupName;
        const jsG = String(newGroupName).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        newOption.setAttribute('onclick', `AccountManager._selectGroup('${prefix}', '${jsG}')`);
        newOption.style.cssText = 'padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;';
        newOption.setAttribute('onmouseover', "this.style.background='rgba(0, 122, 255, 0.1)'");
        newOption.setAttribute('onmouseout', "this.style.background='transparent'");
        newOption.innerHTML = `<i data-lucide="folder" style="width: 14px; height: 14px; margin-right: 8px; vertical-align: middle;"></i>${escapeHtml(newGroupName)}`;
        dropdown.appendChild(newOption);
        if (typeof lucide !== 'undefined') lucide.createIcons();
      }
      this._selectGroup(prefix, newGroupName);
    });
  },

  /**
   * 通用：显示「新建分组」输入弹窗，创建成功后回调
   * @param {(newGroupName: string, allGroups?: string[]) => any} onCreated
   */
  async _showCreateGroupInputModal(onCreated) {
    const inputOverlay = document.createElement('div');
    inputOverlay.className = 'modal-overlay active';
    inputOverlay.id = 'newGroupInputOverlay';
    inputOverlay.style.zIndex = '10001';

    const inputDialog = document.createElement('div');
    inputDialog.className = 'modal-dialog modern-modal';
    inputDialog.style.maxWidth = '350px';

    inputDialog.innerHTML = `
      <div class="modern-modal-header">
        <div class="modal-title-row">
          <i data-lucide="folder-plus" style="width: 20px; height: 20px; color: #007aff;"></i>
          <h3 class="modal-title" style="font-size: 16px;">新建分组</h3>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('newGroupInputOverlay').remove()">
          <i data-lucide="x" style="width: 18px; height: 18px;"></i>
        </button>
      </div>
      <div class="modern-modal-body" style="padding: 16px;">
        <input type="text" id="newGroupNameInput" placeholder="请输入分组名称"
          style="width: 100%; padding: 10px 12px; border: 1px solid #e5e5ea; border-radius: 8px; font-size: 14px; background: var(--glass-bg, rgba(255, 255, 255, 0.65));">
      </div>
      <div class="modern-modal-footer" style="padding: 12px 16px;">
        <button class="btn btn-secondary" style="padding: 8px 16px;" onclick="document.getElementById('newGroupInputOverlay').remove()">取消</button>
        <button class="btn btn-primary" id="confirmNewGroupBtn" style="padding: 8px 16px;">确定</button>
      </div>
    `;

    inputOverlay.appendChild(inputDialog);
    document.body.appendChild(inputOverlay);

    if (typeof lucide !== 'undefined') lucide.createIcons();

    setTimeout(() => {
      const input = document.getElementById('newGroupNameInput');
      if (input) input.focus();
    }, 100);

    const inputEl = document.getElementById('newGroupNameInput');
    if (inputEl) {
      inputEl.onkeypress = (e) => {
        if (e.key === 'Enter') {
          const btn = document.getElementById('confirmNewGroupBtn');
          if (btn) btn.click();
        }
      };
    }

    const confirmBtn = document.getElementById('confirmNewGroupBtn');
    if (confirmBtn) {
      confirmBtn.onclick = async () => {
        const newGroupName = (document.getElementById('newGroupNameInput')?.value || '').trim();
        if (!newGroupName) {
          showCustomAlert('请输入分组名称', 'warning');
          return;
        }
        try {
          const result = await window.ipcRenderer.invoke('add-account-group', newGroupName);
          if (result && result.success) {
            inputOverlay.remove();
            if (typeof onCreated === 'function') {
              try { await onCreated(newGroupName, result.groups); } catch (cbErr) { console.warn('[新建分组] 回调异常:', cbErr); }
            }
            if (typeof showToast === 'function') {
              showToast(`分组 "${newGroupName}" 创建成功`, 'success');
            }
          } else {
            showCustomAlert((result && result.error) || '创建分组失败', 'error');
          }
        } catch (e) {
          showCustomAlert('创建分组失败: ' + e.message, 'error');
        }
      };
    }

    // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
    bindSafeOverlayClose(inputOverlay, () => inputOverlay.remove());
  }
};

// 导出模块
if (typeof module !== 'undefined' && module.exports) {
  module.exports = AccountManager;
}

// 挂载到全局（用于 HTML onclick 调用）
window.AccountManager = AccountManager;

/**
 * @deprecated 以下为兼容旧版全局函数调用的包装器，请直接使用 AccountManager.xxx() 代替
 */
function loadAccounts() {
  return AccountManager.loadAccounts();
}

/** @deprecated 请使用 AccountManager.showAddAccountForm() */
function showAddAccountForm() {
  return AccountManager.showAddAccountForm();
}

/** @deprecated 请使用 AccountManager.hideAddAccountForm() */
function hideAddAccountForm() {
  return AccountManager.hideAddAccountForm();
}

/** @deprecated 请使用 AccountManager.addManualAccount() */
function addManualAccount() {
  return AccountManager.addManualAccount();
}

/** @deprecated 请使用 AccountManager.deleteAllAccounts() */
function deleteAllAccounts() {
  return AccountManager.deleteAllAccounts();
}

/** @deprecated 请使用 AccountManager.exportAccounts() */
function exportAccounts(type = 'all') {
  return AccountManager.exportAccounts(type);
}

/** @deprecated 请使用 AccountManager.exportSelectedAccounts() */
function exportSelectedAccounts() {
  return AccountManager.exportSelectedAccounts();
}

/** @deprecated 请使用 AccountManager.exportToClipboard() */
function exportToClipboard() {
  return AccountManager.exportToClipboard();
}

/** @deprecated 请使用 AccountManager.showGroupManageModal() */
function showGroupManageModal() {
  return AccountManager.showGroupManageModal();
}

/** @deprecated 请使用 AccountManager.moveSelectedAccountsToGroup() */
function moveSelectedAccountsToGroup() {
  return AccountManager.moveSelectedAccountsToGroup();
}

/** @deprecated 请使用 AccountManager.exportAccountsByGroup() */
function exportAccountsByGroup() {
  return AccountManager.exportAccountsByGroup();
}

// ============ 账号实时搜索（顶部搜索框）============

/**
 * 全局：顶部搜索框 oninput 调用，转发给 AccountManager.applySearchFilter
 * @param {string} keyword 用户输入的关键词
 */
function searchAccountsByKeyword(keyword) {
  if (typeof AccountManager === 'undefined' || !AccountManager.applySearchFilter) return;
  AccountManager.applySearchFilter(keyword || '');
}

/**
 * 全局：清空搜索框并恢复显示全部账号（已选分组筛选保持不变）
 */
function clearAccountSearch() {
  const input = document.getElementById('accountSearchInput');
  if (input) {
    input.value = '';
    input.focus();
  }
  if (typeof AccountManager !== 'undefined' && AccountManager.applySearchFilter) {
    AccountManager.applySearchFilter('');
  }
}

// 兼容：确保 HTML inline onclick/oninput 能找到（部分构建环境 top-level function 不挂 window）
if (typeof window !== 'undefined') {
  window.searchAccountsByKeyword = searchAccountsByKeyword;
  window.clearAccountSearch = clearAccountSearch;
}

// 注意：showImportAccountForm 在 renderer.js 中已有实现
// 不需要在这里创建包装器，避免覆盖原有实现

// ============ 自定义确认弹窗 ============

// 确认回调函数
let confirmResolve = null;

/**
 * 显示自定义确认弹窗
 * 支持两种调用方式：
 * 1. showCustomConfirm({ title, message, subMessage, confirmText, type })
 * 2. showCustomConfirm(message, title) - 兼容旧版本
 * @returns {Promise<boolean>} - 用户确认返回 true，取消返回 false
 */
function showCustomConfirm(optionsOrMessage, titleParam) {
  // 兼容旧版本调用方式: showCustomConfirm(message, title)
  let options = {};
  if (typeof optionsOrMessage === 'string') {
    options = {
      title: titleParam || '确认',
      message: optionsOrMessage,
      subMessage: false,
      confirmText: '确定',
      type: 'info'
    };
  } else {
    options = optionsOrMessage || {};
  }

  return new Promise((resolve) => {
    // 如果存在未完成的确认弹窗，先以"取消"结果释放旧 Promise，防止调用链卡死
    if (confirmResolve) {
      confirmResolve(false);
    }
    confirmResolve = resolve;

    const modal = document.getElementById('customConfirmModal');
    const title = document.getElementById('confirmTitle');
    const message = document.getElementById('confirmMessage');
    const subMessage = document.getElementById('confirmSubMessage');
    const actionText = document.getElementById('confirmActionText');
    const actionBtn = document.getElementById('confirmActionBtn');
    const iconContainer = document.getElementById('confirmIconContainer');
    const iconElement = iconContainer ? iconContainer.querySelector('i[data-lucide]') : null;
    const actionIconElement = actionBtn ? actionBtn.querySelector('i[data-lucide]') : null;

    // 设置内容
    if (title) title.textContent = options.title || '确认操作';
    if (message) {
      message.textContent = options.message || '确定要执行此操作吗？';
      // 如果是长文本，调整样式
      if (options.message && options.message.length > 100) {
        message.style.textAlign = 'left';
        message.style.lineHeight = '1.8';
      } else {
        message.style.textAlign = 'center';
        message.style.lineHeight = '1.6';
      }
    }
    if (subMessage) {
      subMessage.textContent = options.subMessage || '此操作无法撤销！';
      subMessage.style.display = options.subMessage === false ? 'none' : 'block';
    }
    if (actionText) actionText.textContent = options.confirmText || '确定';

    // 根据类型设置颜色和图标
    // info类型使用项目主题色（莫兰迪鼠尾草绿），与整体风格协调
    const type = options.type || 'danger';
    const colors = {
      danger: { bg: 'linear-gradient(135deg, #ff3b30 0%, #ff6b6b 100%)', text: '#ff3b30', icon: 'alert-triangle', actionIcon: 'trash-2' },
      warning: { bg: 'linear-gradient(135deg, #ff9500 0%, #ffb84d 100%)', text: '#ff9500', icon: 'alert-triangle', actionIcon: 'check' },
      info: { bg: 'linear-gradient(135deg, #8DA399 0%, #A3B5AA 100%)', text: '#8DA399', icon: 'info', actionIcon: 'check' }
    };
    const color = colors[type] || colors.danger;

    if (iconContainer) iconContainer.style.background = color.bg;
    if (actionBtn) actionBtn.style.background = color.bg;
    if (subMessage) subMessage.style.color = color.text;

    // 更新图标
    if (iconElement) {
      iconElement.setAttribute('data-lucide', color.icon);
    }
    if (actionIconElement) {
      actionIconElement.setAttribute('data-lucide', color.actionIcon);
    }

    // 显示弹窗
    if (modal) {
      modal.classList.add('active');
      // 初始化图标
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    }
  });
}

/**
 * 处理确认操作
 */
function handleConfirmAction() {
  const modal = document.getElementById('customConfirmModal');
  if (modal) modal.classList.remove('active');
  if (confirmResolve) {
    confirmResolve(true);
    confirmResolve = null;
  }
}

/**
 * 处理取消操作
 */
function handleConfirmCancel() {
  const modal = document.getElementById('customConfirmModal');
  if (modal) modal.classList.remove('active');
  if (confirmResolve) {
    confirmResolve(false);
    confirmResolve = null;
  }
}

// ===== 批量刷新动态队列 =====
// 正在运行时，新调用自动把账号追加到队列末尾，循环自动消费
let _batchRefreshRunning = false;
// 动态队列：正在运行的循环会持续消费这个数组
let _batchRefreshQueue = [];
// 已处理过的 email 集合（当前批次内去重）
let _batchRefreshProcessed = new Set();
// 全局计数器（跨追加累计）
let _batchRefreshSuccessCount = 0;
let _batchRefreshFailCount = 0;
let _batchRefreshTotalEnqueued = 0;
let _batchRefreshFailErrors = [];
// 当前弹窗 addLog 的引用（供追加时输出日志）
let _batchRefreshAddLog = null;
// 用于中断
let _batchRefreshAborted = false;

/**
 * 批量刷新积分 - 刷新当前账号管理目录下所有账号的积分信息
 * 显示进度弹窗，逐个查询并更新账号数据
 *
 * 如果已在运行（含后台继续），新选的账号会自动追加到队列末尾，
 * 不弹窗不中断，循环会自动消费新追加的账号。
 *
 * 注：原 10 分钟全局冷却（与 renderer.js 共用 localStorage key 'lastBatchRefreshAt'）
 * 已按用户要求移除，两个批量刷新入口现在可任意重复点击
 */
async function batchRefreshCredits() {
  try {
    // 获取选中的账号
    const selectedAccounts = await AccountManager.getSelectedAccounts();

    if (selectedAccounts.length === 0) {
      showCustomAlert('请先选择要刷新积分的账号（勾选复选框）', 'warning');
      return;
    }

    const accounts = selectedAccounts.filter(acc => acc && acc.email);

    if (accounts.length === 0) {
      showCustomAlert('当前没有账号可刷新', 'info');
      return;
    }

    // 只刷新有 refreshToken 的账号
    const refreshableAccounts = accounts.filter(acc => acc.refreshToken);

    if (refreshableAccounts.length === 0) {
      showCustomAlert('当前没有可刷新的账号（需要先获取Token）', 'warning');
      return;
    }

    // ===== 如果已有批量刷新在运行，直接追加到队列 =====
    if (_batchRefreshRunning) {
      let appendCount = 0;
      for (const acc of refreshableAccounts) {
        if (!_batchRefreshProcessed.has(acc.email) &&
            !_batchRefreshQueue.some(q => q.email === acc.email)) {
          _batchRefreshQueue.push(acc);
          appendCount++;
        }
      }
      _batchRefreshTotalEnqueued += appendCount;
      if (appendCount > 0) {
        // 在当前弹窗日志中输出（如果弹窗还在）
        if (typeof _batchRefreshAddLog === 'function') {
          _batchRefreshAddLog(`>>> 新增 ${appendCount} 个账号已加入队列，排队等待刷新...`, 'info');
        }
        if (typeof showToast === 'function') {
          showToast(`已追加 ${appendCount} 个账号到刷新队列`, 'info');
        }
      } else {
        if (typeof showToast === 'function') {
          showToast('选中的账号已在队列中或已刷新过', 'info');
        }
      }
      return; // 不启动新循环，现有循环会自动消费
    }

    // ===== 首次启动：初始化全局状态 =====
    _batchRefreshRunning = true;
    _batchRefreshAborted = false;
    _batchRefreshSuccessCount = 0;
    _batchRefreshFailCount = 0;
    _batchRefreshFailErrors = [];
    _batchRefreshProcessed = new Set();
    _batchRefreshQueue = [...refreshableAccounts];
    _batchRefreshTotalEnqueued = refreshableAccounts.length;

    // 创建进度弹窗
    const modal = document.createElement('div');
    modal.className = 'modal-overlay active';
    modal.id = 'batchRefreshModal';
    modal.style.zIndex = '10000';
    modal.innerHTML = `
      <div class="modal-dialog modern-modal" style="max-width: 500px;" onclick="event.stopPropagation()">
        <div class="modern-modal-header">
          <div class="modal-title-row">
            <i data-lucide="refresh-cw" style="width: 24px; height: 24px; color: #007aff;"></i>
            <h3 class="modal-title">批量刷新积分</h3>
          </div>
          <button class="modal-close-btn" id="closeBatchRefreshModal" title="关闭">
            <i data-lucide="x" style="width: 20px; height: 20px;"></i>
          </button>
        </div>
        
        <div class="modern-modal-body">
          <div style="margin-bottom: 16px;">
            <div style="display: flex; justify-content: space-between; margin-bottom: 8px;">
              <span style="color: #86868b; font-size: 13px;">刷新进度</span>
              <span id="refreshProgressText" style="color: #1d1d1f; font-size: 13px; font-weight: 500;">0/${_batchRefreshTotalEnqueued}</span>
            </div>
            <div style="height: 6px; background: #e5e5ea; border-radius: 3px; overflow: hidden;">
              <div id="refreshProgressBar" style="height: 100%; background: linear-gradient(90deg, #007aff, #5ac8fa); width: 0%; transition: width 0.3s;"></div>
            </div>
          </div>
          
          <div id="refreshLogContainer" style="background: #1d1d1f; border-radius: 8px; padding: 12px; height: 200px; overflow-y: auto; font-family: 'Monaco', 'Menlo', monospace; font-size: 11px; line-height: 1.5;">
            <div style="color: #34c759;">开始批量刷新积分...</div>
          </div>
        </div>
        
        <div class="modern-modal-footer">
          <div id="refreshStatus" style="flex: 1; text-align: left; color: #86868b; font-size: 13px;">
            正在处理...
          </div>
          <button id="backgroundContinueBtn" class="compact-btn compact-btn-ghost" style="display: none; margin-left: 8px;">
            <i data-lucide="minimize-2" style="width: 14px; height: 14px;"></i> 后台继续
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    const logContainer = document.getElementById('refreshLogContainer');
    const progressBar = document.getElementById('refreshProgressBar');
    const progressText = document.getElementById('refreshProgressText');
    const statusEl = document.getElementById('refreshStatus');
    const closeBtn = document.getElementById('closeBatchRefreshModal');
    const backgroundBtn = document.getElementById('backgroundContinueBtn');

    let backgroundMode = false;  // 后台模式标志

    // 添加日志函数（同时注册到全局引用，供追加时输出）
    function addLog(message, type = 'info') {
      if (!logContainer) return;
      const colors = {
        success: '#34c759',
        error: '#ff3b30',
        warning: '#ff9500',
        info: '#ffffff'
      };
      const log = document.createElement('div');
      log.style.color = colors[type] || colors.info;
      log.textContent = message;
      logContainer.appendChild(log);
      logContainer.scrollTop = logContainer.scrollHeight;
    }
    _batchRefreshAddLog = addLog;

    // 后台继续按钮处理
    backgroundBtn.onclick = () => {
      backgroundMode = true;
      modal.style.display = 'none';  // 隐藏弹窗，但任务继续
      addLog('已切换到后台模式，刷新任务将继续进行...', 'info');
      if (typeof showToast === 'function') {
        showToast('刷新任务已在后台继续，完成后会自动更新', 'info');
      }
    };

    // 关闭按钮处理
    closeBtn.onclick = async () => {
      if (_batchRefreshRunning && !_batchRefreshAborted) {
        const confirmAbort = await showCustomConfirm({
          title: '中断刷新',
          message: '刷新正在进行中，确定要中断吗？',
          subMessage: '已刷新的数据将被保留',
          confirmText: '中断',
          type: 'warning'
        });
        if (confirmAbort) {
          _batchRefreshAborted = true;
          addLog('用户中断了刷新操作', 'warning');
          statusEl.textContent = '已中断';
        }
        return;
      }
      modal.remove();
    };

    // 显示后台继续按钮（刷新开始后显示）
    backgroundBtn.style.display = 'block';
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // ===== 消费循环：从动态队列中逐个取账号处理 =====
    let processedCount = 0;
    while (_batchRefreshQueue.length > 0) {
      if (_batchRefreshAborted) break;

      const account = _batchRefreshQueue.shift();
      // 去重：同一轮内已处理过的跳过
      if (_batchRefreshProcessed.has(account.email)) continue;
      _batchRefreshProcessed.add(account.email);

      processedCount++;

      // 更新进度（仅在非后台模式下更新UI）
      if (!backgroundMode) {
        const pct = (_batchRefreshTotalEnqueued > 0)
          ? Math.round((processedCount / _batchRefreshTotalEnqueued) * 100)
          : 0;
        progressBar.style.width = `${pct}%`;
        progressText.textContent = `${processedCount}/${_batchRefreshTotalEnqueued}`;
        statusEl.textContent = `正在刷新: ${account.email}`;
        addLog(`[${processedCount}/${_batchRefreshTotalEnqueued}] 正在刷新 ${account.email}...`);
      }

      try {
        // 使用 AccountQuery 查询账号信息（批量刷新时强制跳过缓存）
        const queryResult = await window.AccountQuery.queryAccount(account, { force: true });

        if (queryResult.success) {
          // 准备更新的账号数据（用 ?? 保留旧值，避免 null 覆盖已有配额）
          const updateData = {
            id: account.id,
            type: queryResult.planName || account.type || '-',
            // 新版配额字段（日配额/周配额百分比）
            dailyQuotaRemainingPercent: queryResult.dailyQuotaRemainingPercent ?? account.dailyQuotaRemainingPercent,
            weeklyQuotaRemainingPercent: queryResult.weeklyQuotaRemainingPercent ?? account.weeklyQuotaRemainingPercent,
            dailyQuotaResetAtUnix: queryResult.dailyQuotaResetAtUnix ?? account.dailyQuotaResetAtUnix,
            weeklyQuotaResetAtUnix: queryResult.weeklyQuotaResetAtUnix ?? account.weeklyQuotaResetAtUnix,
            billingStrategy: queryResult.billingStrategy ?? account.billingStrategy,
            // 配额上限
            availablePromptCredits: queryResult.availablePromptCredits,
            availableFlowCredits: queryResult.availableFlowCredits,
            monthlyPromptCredits: queryResult.monthlyPromptCredits,
            monthlyFlowCredits: queryResult.monthlyFlowCredits,
            // 超额余额（微美元）— API 未返回时保留已有值，避免覆盖破甲/Devin Extra 写入的数据
            overageBalanceMicros: queryResult.overageBalanceMicros ?? account.overageBalanceMicros ?? 0,
            // 兼容旧版字段
            credits: queryResult.totalCredits || 0,
            usedCredits: queryResult.usedCredits || 0,
            totalCredits: queryResult.totalCredits || 0,
            usage: queryResult.usagePercentage || 0,
            // 完整套餐信息
            planInfo: queryResult.planInfo || null,
            planStart: queryResult.planStart || null,
            queryUpdatedAt: new Date().toISOString()
          };

          // 如果有到期时间信息
          if (queryResult.expiresAt) {
            updateData.expiresAt = queryResult.expiresAt;
          }

          // 如果刷新了 Token，保存新的 Token 信息
          if (queryResult.newTokenData) {
            updateData.idToken = queryResult.newTokenData.idToken;
            updateData.idTokenExpiresAt = queryResult.newTokenData.idTokenExpiresAt;
            updateData.refreshToken = queryResult.newTokenData.refreshToken;
          }

          // 更新账号信息到 JSON 文件
          await window.ipcRenderer.invoke('update-account', updateData);

          if (!backgroundMode) {
            addLog(`✓ ${account.email} - ${queryResult.planName || '-'} (${queryResult.totalCredits || 0}积分)`, 'success');
          }
          _batchRefreshSuccessCount++;
        } else {
          if (!backgroundMode) {
            addLog(`✗ ${account.email} - ${queryResult.error || '未知错误'}`, 'error');
          }
          _batchRefreshFailErrors.push(queryResult.error || '未知错误');
          _batchRefreshFailCount++;
        }
      } catch (error) {
        if (!backgroundMode) {
          addLog(`✗ ${account.email} - ${error.message}`, 'error');
        }
        _batchRefreshFailErrors.push(error.message || '未知异常');
        _batchRefreshFailCount++;
      }

      // 避免请求过快（队列里还有待处理的才等）
      if (_batchRefreshQueue.length > 0 && !_batchRefreshAborted) {
        await new Promise(resolve => setTimeout(resolve, BATCH_REFRESH_INTERVAL_MS));
      }
    }

    // ===== 全部完成 =====
    const successCount = _batchRefreshSuccessCount;
    const failCount = _batchRefreshFailCount;
    const failErrors = _batchRefreshFailErrors;

    // 最终刷新账号列表显示
    if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
      await AccountManager.loadAccounts();
    }

    // 注：原 10 分钟全局冷却标记已移除

    if (backgroundMode) {
      // 后台模式下，显示完成提示
      if (typeof showToast === 'function') {
        showToast(`后台刷新完成！成功 ${successCount} 个，失败 ${failCount} 个`, failCount === 0 ? 'success' : 'warning');
      }
      // 后台模式下不显示弹窗，直接移除
      if (modal && modal.parentNode) {
        modal.remove();
      }
    } else {
      // 前台模式下，显示完成信息
      if (_batchRefreshAborted) {
        addLog(`刷新被中断: 成功 ${successCount} 个，失败 ${failCount} 个`, 'warning');
      } else {
        addLog(`========== 刷新完成 ==========`, 'info');
        addLog(`成功: ${successCount} 个，失败: ${failCount} 个`, successCount > 0 ? 'success' : 'error');
        statusEl.textContent = `完成: 成功 ${successCount} / 失败 ${failCount}`;
        statusEl.style.color = failCount === 0 ? '#34c759' : (successCount > 0 ? '#ff9500' : '#ff3b30');
      }

      // 完成后自动关闭弹窗（1.5秒后）
      setTimeout(() => {
        if (modal && modal.parentNode) {
          modal.remove();
        }
      }, 1500);
    }

    // 检测网络问题并弹出提示（前台/后台都检测）
    if (failCount > 0) {
      const networkKeywords = ['ENOTFOUND', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED',
        '无法连接', 'network', 'Network', 'timeout', 'socket hang up', 'connect EHOSTUNREACH',
        'getaddrinfo', 'fetch failed', 'ERR_NETWORK', 'ERR_CONNECTION'];
      // 'request failed' 被移除，因为它会误杀所有 Axios 报出的 HTTP 状态码错误
      const hasNetworkError = failErrors.some(err => {
        const isHttpError = err.includes('status code'); // 拦截如 Request failed with status code 403
        if (isHttpError) return false;
        return networkKeywords.some(kw => err.includes(kw));
      });
      // 全部失败或存在网络关键词时弹出提示
      if (hasNetworkError) {
        showCustomAlert(
          '<div style="text-align: center; padding: 8px 0;">' +
          '<div style="margin-bottom: 12px;"><svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#ff9500" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg></div>' +
          '<div style="font-size: 15px; font-weight: 600; color: #1d1d1f; margin-bottom: 12px;">网络连接异常</div>' +
          '<div style="font-size: 13px; color: #86868b; line-height: 1.8; text-align: left; background: rgba(255, 149, 0, 0.08); border: 1px solid rgba(255, 149, 0, 0.2); border-radius: 8px; padding: 12px;">' +
          '刷新积分需要访问 Windsurf 服务器，当前所有通道均无法连接。<br><br>' +
          '<span style="color: #1d1d1f; font-weight: 500;">请按以下步骤排查：</span><br>' +
          '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 20 20" style="vertical-align: middle; margin-right: 4px;"><circle cx="10" cy="10" r="9" fill="#ff9500" stroke="none"/><text x="10" y="14" text-anchor="middle" fill="#fff" font-size="11" font-weight="700" font-family="system-ui">1</text></svg> 打开代理工具（魔法），并<span style="color: #ff9500; font-weight: 600;">开启 TUN 模式</span><br>' +
          '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 20 20" style="vertical-align: middle; margin-right: 4px;"><circle cx="10" cy="10" r="9" fill="#007aff" stroke="none"/><text x="10" y="14" text-anchor="middle" fill="#fff" font-size="11" font-weight="700" font-family="system-ui">2</text></svg> 如果香港节点无法使用，请<span style="color: #007aff; font-weight: 600;">切换到其他国外节点</span>（如美国、日本、新加坡等）<br>' +
          '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 20 20" style="vertical-align: middle; margin-right: 4px;"><circle cx="10" cy="10" r="9" fill="#34c759" stroke="none"/><text x="10" y="14" text-anchor="middle" fill="#fff" font-size="11" font-weight="700" font-family="system-ui">3</text></svg> 切换节点后重新刷新积分' +
          '</div>' +
          '</div>',
          'warning', '知道了'
        );
      }
    }

  } catch (error) {
    console.error('批量刷新积分失败:', error);
    showCustomAlert('批量刷新失败: ' + error.message, 'error');
  } finally {
    // 确保异常时也释放全局状态
    _batchRefreshRunning = false;
    _batchRefreshAddLog = null;
    _batchRefreshQueue = [];
    _batchRefreshProcessed = new Set();
  }
}

// ============ 商品购买功能 ============

// API 基础配置（支持备用域名）
const SHOP_API = {
  primary: 'https://api.wfpromax.xyz',
  fallback: 'https://api1.wfpromax.xyz',
  categoryId: 1,  // 类目ID
  timeout: 5000   // 请求超时时间
};

// ============ 商城缓存层 ============
// 缓存 key 前缀
const SHOP_CACHE_PREFIX = 'shopCache_';
// 商品列表缓存有效期（10分钟）
const SHOP_LIST_CACHE_TTL = 10 * 60 * 1000;
// 商品详情缓存有效期（30分钟，详情数据变动少）
const SHOP_DETAIL_CACHE_TTL = 30 * 60 * 1000;

/**
 * 读取缓存（带 TTL 校验）
 */
function shopCacheGet(key, ttl) {
  try {
    const raw = localStorage.getItem(SHOP_CACHE_PREFIX + key);
    if (!raw) return null;
    const cached = JSON.parse(raw);
    if (Date.now() - cached.ts > ttl) return null;
    return cached.data;
  } catch (e) { return null; }
}

/**
 * 写入缓存
 */
function shopCacheSet(key, data) {
  try {
    localStorage.setItem(SHOP_CACHE_PREFIX + key, JSON.stringify({ ts: Date.now(), data }));
  } catch (e) { /* localStorage 满了就不缓存 */ }
}

// 带自动降级的请求函数
async function shopApiRequest(endpoint, options = {}) {
  const reqTimeout = options.timeout || SHOP_API.timeout;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), reqTimeout);

  let primaryError = null;
  let fallbackError = null;

  // 尝试主域名
  try {
    const response = await fetch(`${SHOP_API.primary}${endpoint}`, {
      ...options,
      signal: controller.signal
    });
    clearTimeout(timeoutId);
    return response;
  } catch (err) {
    clearTimeout(timeoutId);
    primaryError = err;
    console.warn('主域名请求失败，切换到备用域名:', err.message);
  }

  // 尝试备用域名
  try {
    const fallbackController = new AbortController();
    const fallbackTimeoutId = setTimeout(() => fallbackController.abort(), reqTimeout);
    const response = await fetch(`${SHOP_API.fallback}${endpoint}`, {
      ...options,
      signal: fallbackController.signal
    });
    clearTimeout(fallbackTimeoutId);
    return response;
  } catch (err) {
    fallbackError = err;
    console.error('备用域名也请求失败:', err.message);
  }

  // 两个域名都失败
  console.warn('[商城] 主域名和备用域名均请求失败');

  // 抛出特殊错误，让调用方显示联系方式
  const error = new Error('网络请求超时 (NETWORK_BOTH_FAILED)，请检查网络或开启代理后重试');
  error.isPrimaryFailed = true;
  error.isFallbackFailed = true;
  throw error;
}



// 当前购买状态
let shopPurchaseState = {
  orderNo: null,
  pollingTimer: null,
  isPolling: false,
  productList: [],        // 类目下所有商品列表
  selectedProductId: null, // 当前选中的商品ID
  goodsData: null,         // 当前商品详情
  payUrl: null,
  selectedPackageIndex: null,
  selectedPayType: 'alipay_qr',
  // 优惠券相关
  appliedCoupon: null,     // 已应用的优惠券 { code, name, discount, finalAmount }
  originalAmount: 0,       // 原价
  finalAmount: 0           // 折后价
};

// 兼容旧变量名
const OPUS_PURCHASE_API = { baseUrl: SHOP_API.primary, goodsId: 1 };
const opusPurchaseState = shopPurchaseState;
// 支付成功状态值集合（已支付，含发货中/已发货/已完成）
// 对齐卡网后端 卡网worker.js:44 完整状态机：weizhifu/daifahuo/shipping/yifahuo/success/refunded/yiguoqi
const PAID_STATUSES = ['success', 'paid', 'SUCCESS', 'PAID', 'daifahuo', 'shipping', 'yifahuo'];
// 已发货完成状态：进入此状态意味着卡密应该已经发出，可以读取 cdkeys
const COMPLETED_STATUSES = ['success', 'yifahuo'];
// 终态失败状态：检测到立即停止轮询，不再等待（refunded=已退款，yiguoqi=已过期）
const TERMINAL_FAIL_STATUSES = ['refunded', 'yiguoqi'];
// 批量刷新账号间隔（毫秒）
const BATCH_REFRESH_INTERVAL_MS = 500;
// 支付轮询最大次数（600次 * 3秒 = 30分钟）：留足卡网定时补发兜底窗口
const PAYMENT_POLL_MAX_COUNT = 600;
// 支付轮询间隔（毫秒）
const PAYMENT_POLL_INTERVAL_MS = 3000;

/**
 * 显示购买商品弹窗
 * 优化策略：有缓存时直接渲染商品卡片（不显示 loading），后台静默刷新数据
 */
async function showOpusPurchaseModal() {
  try {
    // 检查是否有缓存的商品列表
    const cachedList = shopCacheGet('productList', SHOP_LIST_CACHE_TTL);
    const hasCachedData = cachedList && cachedList.length > 0;

    const modal = document.createElement('div');
    modal.className = 'modal-overlay active';
    modal.id = 'opusPurchaseModal';
    modal.style.zIndex = '10000';
    // 点击遮罩层关闭弹窗
    modal.onclick = (e) => { if (e.target === modal) closeOpusPurchaseModal(); };
    modal.innerHTML = `
      <div class="modal-dialog modern-modal" style="max-width: 580px;" onclick="event.stopPropagation()">
        <div class="modern-modal-header">
          <div class="modal-title-row">
            <i data-lucide="shopping-bag" style="width: 24px; height: 24px; color: #f59e0b;"></i>
            <h3 class="modal-title">购买商品</h3>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <!-- 网站购买按钮 -->
            <button onclick="window.ipcRenderer.invoke('open-external-url', 'https://shop.wfpromax.xyz/')" title="在浏览器中打开卡网购买"
                    style="display: flex; align-items: center; gap: 4px; padding: 5px 12px; background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%); color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 12px; font-weight: 500; white-space: nowrap;">
              <i data-lucide="external-link" style="width: 14px; height: 14px;"></i>
              网站购买
            </button>
            <button class="modal-close-btn" onclick="closeOpusPurchaseModal()" title="关闭">
              <i data-lucide="x" style="width: 20px; height: 20px;"></i>
            </button>
          </div>
        </div>
        <div class="modern-modal-body" id="opusPurchaseBody" style="min-height: 200px; max-height: 550px; overflow-y: auto;">
          ${hasCachedData ? '' : `<div style="display: flex; justify-content: center; align-items: center; padding: 40px;">
            <i data-lucide="loader" class="spin-animation" style="width: 32px; height: 32px; color: #f59e0b;"></i>
            <span style="margin-left: 12px; color: #86868b;">正在加载商品列表...</span>
          </div>`}
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    if (!document.getElementById('spin-animation-style')) {
      const style = document.createElement('style');
      style.id = 'spin-animation-style';
      style.textContent = `@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } } .spin-animation { animation: spin 1s linear infinite; }`;
      document.head.appendChild(style);
    }

    if (typeof lucide !== 'undefined') lucide.createIcons();

    // 有缓存时：立即渲染缓存数据，后台静默刷新
    if (hasCachedData) {
      shopPurchaseState.productList = cachedList;
      shopPurchaseState.selectedProductId = cachedList[0].id;
      renderShopContent();
      // 后台静默刷新（不阻塞 UI）
      loadShopProductList(true);
    } else {
      // 无缓存：正常加载（显示 loading）
      await loadShopProductList();
    }
  } catch (error) {
    console.error('显示购买弹窗失败:', error);
    showCustomAlert('加载失败: ' + error.message, 'error');
  }
}

/**
 * 加载商品列表（类目下所有商品）
 * @param {boolean} silent - 静默模式：后台刷新时不显示 loading，仅更新缓存和内存数据
 */
async function loadShopProductList(silent = false) {
  const body = document.getElementById('opusPurchaseBody');
  if (!body) return;

  try {
    const response = await shopApiRequest(`/api/shop/category/${SHOP_API.categoryId}`);
    const data = await response.json();

    if (data.code !== 0 || !data.data || data.data.length === 0) {
      // 静默模式下不动 UI（用户正在看缓存数据）
      if (silent) return;
      // 商品列表为空时，显示引导页面
      body.innerHTML = `
        <div style="padding: 30px; text-align: center;">
          <div style="width: 64px; height: 64px; background: linear-gradient(135deg, #ff9500 0%, #ff6b00 100%); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;">
            <i data-lucide="package-x" style="width: 32px; height: 32px; color: white;"></i>
          </div>
          <h3 style="font-size: 18px; color: #1d1d1f; margin-bottom: 8px;">暂无商品</h3>
          <p style="color: #86868b; font-size: 14px; margin-bottom: 24px;">当前暂无可购买的商品</p>
          <div style="padding: 16px; background: linear-gradient(135deg, rgba(59,130,246,0.1) 0%, rgba(37,99,235,0.1) 100%); border-radius: 12px; border: 2px solid rgba(59,130,246,0.3); margin-bottom: 20px;">
            <div style="display: flex; align-items: center; justify-content: center; margin-bottom: 12px;">
              <i data-lucide="shopping-bag" style="width: 20px; height: 20px; color: #3b82f6; margin-right: 8px;"></i>
              <span style="font-size: 14px; font-weight: 600; color: #3b82f6;">购买账号</span>
            </div>
            <p style="color: #1d1d1f; font-size: 13px; margin: 0 0 8px 0;">您可前往系统设置里的【购买账号】按钮进行购买</p>
            <p style="color: #ff9500; font-size: 12px; margin: 0; font-weight: 500;">⚠️ 请在购买前看清楚温馨提示！</p>
          </div>
          <div style="display: flex; gap: 12px;">
            <button onclick="closeOpusPurchaseModal()" style="flex: 1; padding: 12px; background: #e5e5ea; color: #1d1d1f; border: none; border-radius: 8px; cursor: pointer; font-size: 14px;">关闭</button>
            <button onclick="closeOpusPurchaseModal(); setTimeout(() => { const buyCardBtn = document.getElementById('buy-card-btn'); if(buyCardBtn) buyCardBtn.click(); }, 300);" style="flex: 1; padding: 12px; background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%); color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600;">前往购买账号</button>
          </div>
        </div>
      `;
      if (typeof lucide !== 'undefined') lucide.createIcons();
      return;
    }

    // 分类接口已返回上架商品的基础数据（name/price/stock/images/auto），直接用于渲染卡片
    const availableProducts = data.data;

    // 更新缓存和内存状态
    shopCacheSet('productList', availableProducts);
    shopPurchaseState.productList = availableProducts;
    if (!shopPurchaseState.selectedProductId) {
      shopPurchaseState.selectedProductId = availableProducts[0].id;
    }

    // 静默模式下，如果库存/价格有变化才静默刷新卡片，否则不动 UI
    if (silent) {
      // 对比关键字段是否有变化（库存、价格、商品数量）
      const oldList = shopCacheGet('productList_prev', Infinity);
      const changed = !oldList || oldList.length !== availableProducts.length ||
        availableProducts.some((p, i) => !oldList[i] || p.stock !== oldList[i].stock || p.price !== oldList[i].price);
      if (changed) {
        shopCacheSet('productList_prev', availableProducts);
        // 仅当弹窗还在显示商品卡片时才刷新（避免覆盖支付页面）
        const isShowingCards = body.querySelector('[onclick*="showProductDetailModal"]');
        if (isShowingCards) renderShopContent();
      }
      return;
    }

    // 非静默模式：正常渲染
    renderShopContent();
  } catch (error) {
    // 静默模式下网络失败不影响用户（用户正在看缓存数据）
    if (silent) { console.warn('[商城] 后台静默刷新失败:', error.message); return; }

    console.error('加载商品列表失败:', error);

    // 无论什么错误，都引导用户直接打开购买网站
    body.innerHTML = `
      <div style="padding: 24px; text-align: center;">
        <div style="width: 56px; height: 56px; background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 14px;">
          <i data-lucide="wifi-off" style="width: 28px; height: 28px; color: white;"></i>
        </div>
        <h3 style="font-size: 17px; color: #1d1d1f; margin-bottom: 6px;">商城加载失败</h3>
        <p style="color: #86868b; font-size: 13px; margin-bottom: 16px;">无法连接到商城服务器，请直接前往网站购买</p>
        
        <!-- 直接打开购买网站 -->
        <button onclick="window.ipcRenderer.invoke('open-external-url', 'https://shop.wfpromax.xyz/')" 
                style="width: 100%; padding: 12px; background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%); color: white; border: none; border-radius: 10px; cursor: pointer; font-size: 15px; font-weight: 600; margin-bottom: 14px; display: flex; align-items: center; justify-content: center; gap: 8px;">
          <i data-lucide="external-link" style="width: 18px; height: 18px;"></i>
          打开购买网站
        </button>
        
        <!-- 排查建议 -->
        <div style="padding: 12px; background: rgba(255,149,0,0.1); border-radius: 10px; border: 1px dashed #ff9500; margin-bottom: 14px; text-align: left;">
          <div style="font-size: 12px; font-weight: 600; color: #f59e0b; margin-bottom: 8px;">💡 如需在软件内购买，请尝试：</div>
          <div style="font-size: 12px; color: #1d1d1f; line-height: 1.8;">
            1. 打开代理工具（魔法），并<strong style="color: #ff9500;">开启 TUN 模式</strong><br>
            2. 尝试<strong style="color: #007aff;">切换多个不同节点</strong>（如美国、日本、新加坡等）<br>
            3. 切换节点后点击下方重试按钮
          </div>
        </div>
        
        <!-- 联系技术支持 -->
        <div style="padding: 12px; background: linear-gradient(135deg, rgba(59,130,246,0.1) 0%, rgba(37,99,235,0.1) 100%); border-radius: 10px; border: 1px solid rgba(59,130,246,0.3); margin-bottom: 14px;">
          <div style="font-size: 12px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">📞 如仍无法解决，请联系技术支持</div>
          <div style="display: flex; justify-content: center; gap: 16px;">
            <div style="display: flex; align-items: center; gap: 6px;">
              <span style="background: #3b82f6; color: white; padding: 1px 6px; border-radius: 4px; font-weight: bold; font-size: 10px;">QQ</span>
              <span style="font-family: monospace; font-weight: 600; font-size: 13px; color: #1d1d1f;">218 119 4384</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px;">
              <span style="background: #10b981; color: white; padding: 1px 6px; border-radius: 4px; font-weight: bold; font-size: 10px;">微信</span>
              <span style="font-family: monospace; font-weight: 600; font-size: 13px; color: #1d1d1f;">US666377</span>
            </div>
          </div>
        </div>
        
        <div style="display: flex; gap: 10px;">
          <button onclick="closeOpusPurchaseModal()" style="flex: 1; padding: 10px; background: #e5e5ea; color: #1d1d1f; border: none; border-radius: 8px; cursor: pointer; font-size: 13px;">关闭</button>
          <button onclick="loadShopProductList()" style="flex: 1; padding: 10px; background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 13px; font-weight: 600;">重试</button>
        </div>
      </div>
    `;
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }
}

/**
 * 获取商品图片完整链接
 */
function getShopImageUrl(path) {
  if (!path) return '';
  if (path.startsWith('http')) return path;
  return 'https://img.wfpromax.xyz' + (path.startsWith('/') ? path : '/' + path);
}

/**
 * 渲染商品内容（商品卡片列表，点击进入详情弹窗）
 */
async function renderShopContent() {
  const body = document.getElementById('opusPurchaseBody');
  if (!body) return;

  const products = shopPurchaseState.productList;

  // 提示文字
  const tipHtml = `<div style="margin-bottom: 14px; padding: 10px 14px; background: linear-gradient(135deg, rgba(245,158,11,0.06) 0%, rgba(217,119,6,0.06) 100%); border-radius: 8px; border: 1px solid rgba(245,158,11,0.2); display: flex; align-items: center; gap: 8px;">
    <i data-lucide="mouse-pointer-click" style="width: 16px; height: 16px; color: #f59e0b; flex-shrink: 0;"></i>
    <span style="font-size: 12px; color: #b45309;">点击商品卡片查看详情并购买</span>
  </div>`;

  // 生成商品卡片列表（每行3个）
  let cardsHtml = `<div style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px;">`;
  products.forEach(product => {
    // 解析发货模式与库存 (对齐卡网商品列表逻辑)
    const autoMode = product.auto;
    const cdkeyCount = product.cdkey_count || 0;
    const stockNum = product.stock || 0;

    let skuTotalStock = 0;
    let hasInfiniteStock = false;
    if (autoMode == 5 && product.skus) {
        try {
            const skuArr = typeof product.skus === 'string' ? JSON.parse(product.skus) : product.skus;
            if (Array.isArray(skuArr)) {
                skuTotalStock = skuArr.reduce((sum, s) => {
                    const parsed = parseInt(s.stock);
                    if (isNaN(parsed) && typeof s.stock === 'string' && s.stock.includes('充足')) {
                        hasInfiniteStock = true;
                        return sum;
                    }
                    return sum + (parsed || 0);
                }, 0);
            }
        } catch(e) {}
    }

    const isAutoMode = (autoMode == 1 || autoMode == 2 || autoMode == 4 || (autoMode == 5 && (skuTotalStock > 0 || hasInfiniteStock || cdkeyCount > 0 || stockNum > 0)));
    const isVirtualMode = (autoMode == 3);

    let stockDisplay;
    if (autoMode == 5) {
        if (product.skus && product.skus.length > 0) {
            stockDisplay = skuTotalStock > 0 ? skuTotalStock : '充足';
        } else {
            stockDisplay = stockNum > 0 ? stockNum : '充足';
        }
    } else if (autoMode == 2 || autoMode == 4 || autoMode == 3) {
        stockDisplay = '充足';
    } else if (cdkeyCount > 0) {
        stockDisplay = cdkeyCount;
    } else if (stockNum > 0) {
        stockDisplay = stockNum;
    } else {
        stockDisplay = '充足';
    }

    const deliveryTagText = isVirtualMode ? '即时发货' : (isAutoMode ? '自动发货' : '24h发货');
    const deliveryTagStyle = (isVirtualMode || isAutoMode) 
        ? 'color: #34c759; background: rgba(52,199,89,0.1);' 
        : 'color: #3b82f6; background: rgba(59,130,246,0.1);';
    const deliveryTag = `<span style="font-size: 10px; ${deliveryTagStyle} padding: 2px 6px; border-radius: 4px;">${deliveryTagText}</span>`;

    const stockColor = (stockDisplay === '充足' || stockDisplay > 5) ? '#34c759' : (stockDisplay > 0 ? '#ff9500' : '#ff3b30');

    // 商品封面图
    const rawImgUrl = product.images ? product.images.split(',')[0].trim() : '';
    const imgUrl = getShopImageUrl(rawImgUrl);
    const imgHtml = imgUrl
      ? `<div style="width: 100%; border-radius: 8px; overflow: hidden; margin-bottom: 8px; background: #f5f5f7; display: flex; align-items: center; justify-content: center;"><img src="${imgUrl}" style="width: 100%; height: auto; display: block;" onerror="this.style.display='none'"></div>`
      : `<div style="width: 100%; aspect-ratio: 1/1; border-radius: 8px; margin-bottom: 8px; background: linear-gradient(135deg, rgba(245,158,11,0.1) 0%, rgba(217,119,6,0.1) 100%); display: flex; align-items: center; justify-content: center;"><i data-lucide="package" style="width: 32px; height: 32px; color: #d97706;"></i></div>`;

    cardsHtml += `
      <div onclick="showProductDetailModal(${product.id})" 
           style="padding: 10px; border: 1.5px solid #e5e5ea; border-radius: 12px; cursor: pointer; background: white; transition: all 0.2s; position: relative;"
           onmouseenter="this.style.borderColor='#f59e0b'; this.style.transform='translateY(-2px)'; this.style.boxShadow='0 4px 12px rgba(245,158,11,0.15)'"
           onmouseleave="this.style.borderColor='#e5e5ea'; this.style.transform='none'; this.style.boxShadow='none'">
        ${imgHtml}
        <div style="font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 6px; line-height: 1.3; min-height: 34px;">${product.name}</div>
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;">
          <span style="font-size: 17px; font-weight: 700; color: #f59e0b;">¥${product.price}</span>
          ${deliveryTag}
        </div>
        <div style="font-size: 11px; color: ${stockColor};">库存: ${stockDisplay}</div>
      </div>
    `;
  });
  cardsHtml += `</div>`;

  body.innerHTML = `<div style="padding: 6px 0;">${tipHtml}${cardsHtml}</div>`;
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * 切换选中的商品（直接打开详情弹窗）
 */
async function selectShopProduct(productId) {
  shopPurchaseState.selectedProductId = productId;
  shopPurchaseState.selectedPackageIndex = null;
  showProductDetailModal(productId);
}

/**
 * 切换优惠券输入框显示
 */
function toggleCouponInput() {
  const area = document.getElementById('couponInputArea');
  const appliedArea = document.getElementById('couponApplied');
  // 如果已应用优惠券，不显示输入框
  if (shopPurchaseState.appliedCoupon) return;
  if (area) {
    area.style.display = area.style.display === 'none' ? 'block' : 'none';
  }
}

/**
 * 验证并应用优惠券
 */
async function applyCoupon() {
  const codeInput = document.getElementById('couponCode');
  const resultEl = document.getElementById('couponResult');
  const applyBtn = document.getElementById('couponApplyBtn');
  const code = codeInput?.value?.trim();

  if (!code) {
    if (resultEl) resultEl.innerHTML = '<span style="color: #ff3b30;">请输入优惠券码</span>';
    return;
  }

  // 获取当前价格
  const goods = shopPurchaseState.goodsData;
  if (!goods) {
    if (resultEl) resultEl.innerHTML = '<span style="color: #ff3b30;">请先选择商品</span>';
    return;
  }

  let amount = parseFloat(goods.price);
  if (shopPurchaseState.selectedPackageIndex !== null && goods.quantity_packages) {
    try {
      const packages = JSON.parse(goods.quantity_packages);
      if (packages[shopPurchaseState.selectedPackageIndex]) {
        amount = parseFloat(packages[shopPurchaseState.selectedPackageIndex].price);
      }
    } catch (e) { }
  }

  // 显示加载状态
  if (applyBtn) {
    applyBtn.disabled = true;
    applyBtn.textContent = '验证中...';
  }
  if (resultEl) resultEl.innerHTML = '';

  try {
    const response = await shopApiRequest('/api/coupon/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      timeout: 10000,
      body: JSON.stringify({
        codes: [code],
        goods_id: shopPurchaseState.selectedProductId || goods.id,
        amount: amount
      })
    });
    const result = await response.json();

    if (result.code !== 0) {
      throw new Error(result.message || '验证失败');
    }

    const data = result.data;

    // 检查是否有错误
    if (data.errors && data.errors.length > 0) {
      if (resultEl) resultEl.innerHTML = `<span style="color: #ff3b30;">${data.errors[0].error}</span>`;
      return;
    }

    // 检查是否有有效优惠券
    if (!data.valid_coupons || data.valid_coupons.length === 0) {
      if (resultEl) resultEl.innerHTML = '<span style="color: #ff3b30;">优惠券无效或不适用于该商品</span>';
      return;
    }

    // 应用优惠券
    const coupon = data.valid_coupons[0];
    shopPurchaseState.appliedCoupon = {
      code: coupon.code,
      name: coupon.name,
      discount: parseFloat(data.total_discount),
      originalAmount: parseFloat(data.original_amount),
      finalAmount: parseFloat(data.final_amount)
    };
    shopPurchaseState.originalAmount = parseFloat(data.original_amount);
    shopPurchaseState.finalAmount = parseFloat(data.final_amount);

    // 更新 UI
    const inputArea = document.getElementById('couponInputArea');
    const appliedArea = document.getElementById('couponApplied');
    const toggleEl = document.getElementById('couponToggle');

    if (inputArea) inputArea.style.display = 'none';
    if (toggleEl) toggleEl.style.display = 'none';
    if (appliedArea) {
      appliedArea.style.display = 'block';
      document.getElementById('couponAppliedName').textContent = coupon.name || coupon.code;
      document.getElementById('couponAppliedDiscount').textContent = `-¥${data.total_discount}`;
    }

    // 更新购买按钮价格
    updateBuyButtonPrice();

  } catch (error) {
    console.error('优惠券验证失败:', error);
    if (resultEl) resultEl.innerHTML = `<span style="color: #ff3b30;">${error.message || '网络错误，请重试'}</span>`;
  } finally {
    if (applyBtn) {
      applyBtn.disabled = false;
      applyBtn.textContent = '验证';
    }
  }
}

/**
 * 移除已应用的优惠券
 */
function removeCoupon() {
  shopPurchaseState.appliedCoupon = null;
  shopPurchaseState.originalAmount = 0;
  shopPurchaseState.finalAmount = 0;

  // 恢复 UI
  const inputArea = document.getElementById('couponInputArea');
  const appliedArea = document.getElementById('couponApplied');
  const toggleEl = document.getElementById('couponToggle');
  const codeInput = document.getElementById('couponCode');
  const resultEl = document.getElementById('couponResult');

  if (appliedArea) appliedArea.style.display = 'none';
  if (toggleEl) toggleEl.style.display = 'flex';
  if (inputArea) inputArea.style.display = 'none';
  if (codeInput) codeInput.value = '';
  if (resultEl) resultEl.innerHTML = '';

  // 更新购买按钮价格
  updateBuyButtonPrice();
}

/**
 * 更新购买按钮上的价格显示
 */
function updateBuyButtonPrice() {
  const goods = shopPurchaseState.goodsData;
  if (!goods) return;

  let price = parseFloat(goods.price);
  if (shopPurchaseState.selectedPackageIndex !== null && goods.quantity_packages) {
    try {
      const packages = JSON.parse(goods.quantity_packages);
      if (packages[shopPurchaseState.selectedPackageIndex]) {
        price = parseFloat(packages[shopPurchaseState.selectedPackageIndex].price);
      }
    } catch (e) { }
  }

  const buyBtn = document.getElementById('opusBuyBtn');
  const topPriceEl = document.getElementById('productDetailTopPrice');

  if (shopPurchaseState.appliedCoupon) {
    const finalPrice = shopPurchaseState.finalAmount;
    if (buyBtn) buyBtn.innerHTML = `立即购买 <span style="text-decoration: line-through; opacity: 0.7; font-size: 13px;">¥${price}</span> <span style="font-size: 17px;">¥${finalPrice.toFixed(2)}</span>`;
    if (topPriceEl) topPriceEl.innerHTML = `¥${finalPrice.toFixed(2)}`;
  } else {
    if (buyBtn) buyBtn.textContent = `立即购买 ¥${price}`;
    if (topPriceEl) topPriceEl.innerHTML = `¥${price}`;
  }
}

/**
 * 显示商品详情独立弹窗（第二级弹窗，覆盖在购买弹窗之上）
 * 包含：商品描述、图片、套餐选择、邮箱输入、优惠券、支付方式、购买按钮
 * 优化：优先用 localStorage 缓存秒开，后台异步刷新
 */
async function showProductDetailModal(productId) {
  // 移除已有的详情弹窗（防重复）
  const existingModal = document.getElementById('productDetailModal');
  if (existingModal) existingModal.remove();

  // 从已加载的商品列表获取基础数据
  let goods = shopPurchaseState.productList.find(p => p.id === productId);

  // 尝试从 localStorage 读取详情缓存（30分钟有效期）
  const cachedDetail = shopCacheGet(`detail_${productId}`, SHOP_DETAIL_CACHE_TTL);
  if (cachedDetail) {
    // 合并缓存的详情数据（description / quantity_packages / product_images 等）
    goods = { ...goods, ...cachedDetail };
  }

  // 判断是否需要请求 API（缺少关键详情字段时才请求）
  const needsFetch = !goods || !goods.description || !goods.quantity_packages;

  if (needsFetch) {
    try {
      const response = await shopApiRequest(`/api/shop/goods/${productId}`);
      const data = await response.json();
      if (data.code === 0 && data.data) {
        goods = { ...goods, ...data.data };
        // 缓存到 localStorage（持久化）
        shopCacheSet(`detail_${productId}`, data.data);
        // 同步到内存 productList
        const idx = shopPurchaseState.productList.findIndex(p => p.id === productId);
        if (idx !== -1) shopPurchaseState.productList[idx] = goods;
      }
    } catch (e) {
      console.warn('获取商品详情失败:', e);
    }
  } else {
    // 缓存命中，后台静默刷新详情（不阻塞 UI）
    shopApiRequest(`/api/shop/goods/${productId}`).then(async (res) => {
      try {
        const data = await res.json();
        if (data.code === 0 && data.data) {
          shopCacheSet(`detail_${productId}`, data.data);
          // 同步到内存 productList
          const idx = shopPurchaseState.productList.findIndex(p => p.id === productId);
          if (idx !== -1) shopPurchaseState.productList[idx] = { ...shopPurchaseState.productList[idx], ...data.data };
        }
      } catch (e) { /* 静默失败 */ }
    }).catch(() => { /* 静默失败 */ });
  }

  if (!goods) {
    showCustomAlert('商品信息获取失败', 'error');
    return;
  }

  // 如果商品已下架
  if (goods.shelf === 1) {
    showCustomAlert('该商品已下架，请选择其他商品', 'warning');
    return;
  }

  // 设置到全局状态
  shopPurchaseState.selectedProductId = productId;
  shopPurchaseState.goodsData = goods;
  shopPurchaseState.selectedPackageIndex = null;
  shopPurchaseState.selectedPayType = 'alipay_qr';
  // 清除之前的优惠券
  shopPurchaseState.appliedCoupon = null;
  shopPurchaseState.originalAmount = 0;
  shopPurchaseState.finalAmount = 0;

  // 解析发货模式与库存 (对齐卡网商品详情逻辑)
  const autoMode = goods.auto;
  const cdkeyCount = goods.cdkey_count || 0;
  const stockNum = goods.stock || 0;

  let skuTotalStock = 0;
  let hasInfiniteStock = false;
  if (autoMode == 5 && goods.skus) {
      try {
          const skuArr = typeof goods.skus === 'string' ? JSON.parse(goods.skus) : goods.skus;
          if (Array.isArray(skuArr)) {
              skuTotalStock = skuArr.reduce((sum, s) => {
                  const parsed = parseInt(s.stock);
                  if (isNaN(parsed) && typeof s.stock === 'string' && s.stock.includes('充足')) {
                      hasInfiniteStock = true;
                      return sum;
                  }
                  return sum + (parsed || 0);
              }, 0);
          }
      } catch(e) {}
  }

  const isAutoMode = (autoMode == 1 || autoMode == 2 || autoMode == 4 || (autoMode == 5 && (skuTotalStock > 0 || hasInfiniteStock || cdkeyCount > 0 || stockNum > 0)));
  const isVirtualMode = (autoMode == 3);

  let stockDisplay;
  if (autoMode == 5) {
      if (goods.skus && goods.skus.length > 0) {
          stockDisplay = skuTotalStock > 0 ? skuTotalStock : '充足';
      } else {
          stockDisplay = stockNum > 0 ? stockNum : '充足';
      }
  } else if (autoMode == 2 || autoMode == 4 || autoMode == 3) {
      stockDisplay = '充足';
  } else if (cdkeyCount > 0) {
      stockDisplay = cdkeyCount;
  } else if (stockNum > 0) {
      stockDisplay = stockNum;
  } else {
      stockDisplay = '充足';
  }

  // 发货方式标识
  const deliveryTagText = isVirtualMode ? '即时发货' : (isAutoMode ? '系统自动发货' : '24小时内人工发货');
  const deliveryColor = (isVirtualMode || isAutoMode) ? '#34c759' : '#3b82f6';
  const deliveryHtml = `<span style="display: inline-flex; align-items: center; font-size: 12px; color: ${deliveryColor};"><span style="width: 6px; height: 6px; background: ${deliveryColor}; border-radius: 50%; margin-right: 4px;"></span>${deliveryTagText}</span>`;

  let imagesHtml = '';
  const imgList = [];
  if (goods.product_images) {
    // product_images 可能包含多张图（逗号分隔）
    goods.product_images.split(',').forEach(url => {
      const trimmed = url.trim();
      if (trimmed && !imgList.includes(getShopImageUrl(trimmed))) imgList.push(getShopImageUrl(trimmed));
    });
  }
  if (imgList.length > 0) {
    // 将图片列表存储到全局变量，避免 JSON 嵌入 HTML 属性引号冲突
    window._imgViewerList = imgList;
    imagesHtml = `<div style="margin-bottom: 14px;">
      <div style="font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">商品详情图 <span style="font-size: 11px; color: #86868b; font-weight: 400;">（点击放大查看）</span></div>
      <div style="display: flex; gap: 8px; overflow-x: auto; padding-bottom: 6px;">`;
    imgList.forEach((url, idx) => {
      imagesHtml += `<img src="${url}" style="height: 200px; width: auto; object-fit: contain; border-radius: 10px; cursor: zoom-in; flex-shrink: 0; border: 1px solid #e5e5ea; transition: transform 0.15s;" 
        onmouseenter="this.style.transform='scale(1.03)'" onmouseleave="this.style.transform='none'"
        onclick="openImageViewer(${idx})" onerror="this.style.display='none'">`;
    });
    imagesHtml += `</div></div>`;
  }

  // 商品描述区域（渲染富文本 HTML）
  let descHtml = '';
  if (goods.description) {
    // 过滤掉 description 中的换行符 \\n，转为 <br>
    let cleanDesc = goods.description.replace(/\\n/g, '<br>');
    descHtml = `
      <div style="margin-bottom: 14px;">
        <div style="font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">商品介绍</div>
        <div style="font-size: 13px; color: #333; line-height: 1.6; padding: 12px; background: #f9f9fb; border-radius: 10px; border: 1px solid #f0f0f2; word-break: break-word; max-height: 200px; overflow-y: auto;">${cleanDesc}</div>
      </div>`;
  }

  // 解析套餐
  let packages = [];
  if (goods.quantity_packages) {
    try { packages = JSON.parse(goods.quantity_packages); } catch (e) { }
  }

  // 合并单买选项并排序（按数量升序排列，即买1个优先显示在前面）
  const allOptions = [];
  if (packages.length > 0) {
    packages.forEach((pkg, index) => {
      allOptions.push({ isSingle: false, originalIndex: index, quantity: pkg.quantity, price: pkg.price, tag: pkg.tag });
    });
    allOptions.push({ isSingle: true, originalIndex: null, quantity: 1, price: goods.price, tag: null });
    allOptions.sort((a, b) => a.quantity - b.quantity);
  }

  // 确定默认选中项（默认选择排在第一个的最优惠/最大数量选项）
  let defaultPrice = goods.price;
  if (allOptions.length > 0) {
    shopPurchaseState.selectedPackageIndex = allOptions[0].originalIndex;
    defaultPrice = allOptions[0].price;
  } else {
    shopPurchaseState.selectedPackageIndex = null;
  }

  // 套餐选择 HTML（只有有套餐时才显示）
  let packagesHtml = '';
  if (allOptions.length > 0) {
    const isOpusProduct = goods.name.includes('Opus') || goods.name.includes('解锁');
    const creditPerUnit = 100;

    packagesHtml = `<div style="margin-bottom: 14px;">
      <div style="font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">选择购买方式</div>`;

    allOptions.forEach((option) => {
      const isSingle = option.isSingle;
      const optionId = isSingle ? 'opusOption_single' : `opusOption_${option.originalIndex}`;
      const onClickParam = isSingle ? 'null' : option.originalIndex;
      const title = `买${option.quantity}个`;
      const tagHtml = option.tag ? `<span style="background: ${option.tag === 'recommend' ? '#34c759' : '#ff9500'}; color: white; font-size: 10px; padding: 1px 5px; border-radius: 4px; margin-left: 6px;">${option.tag === 'recommend' ? '推荐' : '热门'}</span>` : '';
      const pkgDesc = isOpusProduct ? `<div style="font-size: 11px; color: #34c759;">总共${option.quantity * creditPerUnit}积分</div>` : '';

      const isSelected = (shopPurchaseState.selectedPackageIndex === option.originalIndex);
      const borderColor = isSelected ? '#f59e0b' : '#e5e5ea';
      const bgColor = isSelected ? 'rgba(245,158,11,0.1)' : 'white';

      packagesHtml += `
        <div id="${optionId}" class="opus-option" onclick="selectOpusPurchaseOption(${onClickParam})" 
             style="padding: 10px 12px; border: 2px solid ${borderColor}; border-radius: 8px; cursor: pointer; margin-bottom: 6px; background: ${bgColor};">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <div><div style="font-weight: 600; color: #1d1d1f; font-size: 13px;">${title}${tagHtml}</div>${pkgDesc}</div>
            <div style="font-size: 17px; font-weight: 700; color: #f59e0b;">¥${option.price}</div>
          </div>
        </div>`;
    });
    packagesHtml += `</div>`;
  }

  // 创建第二级弹窗 overlay（z-index 高于主弹窗）
  const detailModal = document.createElement('div');
  detailModal.className = 'modal-overlay active';
  detailModal.id = 'productDetailModal';
  detailModal.style.zIndex = '10001';
  detailModal.onclick = (e) => { if (e.target === detailModal) closeProductDetailModal(); };

  detailModal.innerHTML = `
    <div class="modal-dialog modern-modal" style="max-width: 560px; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden;" onclick="event.stopPropagation()">
      <div class="modern-modal-header" style="flex-shrink: 0;">
        <div class="modal-title-row" style="flex: 1; min-width: 0;">
          <i data-lucide="package" style="width: 22px; height: 22px; color: #f59e0b; flex-shrink: 0;"></i>
          <h3 class="modal-title" style="font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${goods.name}</h3>
        </div>
        <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
          ${deliveryHtml}
          <button class="modal-close-btn" onclick="closeProductDetailModal()" title="返回">
            <i data-lucide="x" style="width: 18px; height: 18px;"></i>
          </button>
        </div>
      </div>
      <div class="modern-modal-body" style="flex: 1; overflow-y: auto; overflow-x: hidden; min-height: 0; padding: 16px;">
        <!-- 价格信息头部 -->
        <div style="text-align: center; margin-bottom: 14px; padding: 12px; background: linear-gradient(135deg, rgba(245,158,11,0.08) 0%, rgba(217,119,6,0.08) 100%); border-radius: 10px;">
          <div id="productDetailTopPrice" style="font-size: 28px; font-weight: 800; color: #f59e0b; margin-bottom: 2px;">¥${defaultPrice}</div>
          <div style="font-size: 12px; color: #86868b;">库存: ${stockDisplay}</div>
        </div>

        <!-- 套餐选择 -->
        ${packagesHtml}

        <!-- 邮箱输入 -->
        <div style="margin-bottom: 14px;">
          <label style="display: block; margin-bottom: 5px; font-weight: 500; color: #1d1d1f; font-size: 13px;">您的邮箱</label>
          <input type="email" id="opusPurchaseEmail" placeholder="用于接收订单信息和账号" 
                 style="width: 100%; padding: 10px; border: 1px solid #e5e5ea; border-radius: 8px; font-size: 13px; box-sizing: border-box;">
        </div>

        <!-- 优惠券区域 -->
        <div style="margin-bottom: 14px;">
          <div id="couponToggle" onclick="toggleCouponInput()" style="display: flex; align-items: center; cursor: pointer; color: #007aff; font-size: 12px; margin-bottom: 6px;">
            <i data-lucide="ticket" style="width: 13px; height: 13px; margin-right: 4px;"></i>
            <span id="couponToggleText">有优惠券？点击使用</span>
          </div>
          <div id="couponInputArea" style="display: none;">
            <div style="display: flex; gap: 8px;">
              <input type="text" id="couponCode" placeholder="输入优惠券码" 
                     style="flex: 1; padding: 9px; border: 1px solid #e5e5ea; border-radius: 8px; font-size: 13px;">
              <button onclick="applyCoupon()" id="couponApplyBtn"
                      style="padding: 9px 14px; background: #007aff; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 12px; white-space: nowrap;">验证</button>
            </div>
            <div id="couponResult" style="margin-top: 6px; font-size: 12px;"></div>
          </div>
          <div id="couponApplied" style="display: none; padding: 8px; background: rgba(52,199,89,0.1); border-radius: 8px; border: 1px solid rgba(52,199,89,0.3);">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <div>
                <span style="color: #34c759; font-weight: 600; font-size: 13px;" id="couponAppliedName"></span>
                <span style="color: #86868b; font-size: 11px; margin-left: 6px;" id="couponAppliedDiscount"></span>
              </div>
              <button onclick="removeCoupon()" style="background: none; border: none; color: #ff3b30; cursor: pointer; font-size: 11px;">移除</button>
            </div>
          </div>
        </div>

        <!-- 商品描述 -->
        ${descHtml}

        <!-- 商品详情图片（放在描述后面，可横向滑动） -->
        ${imagesHtml}

        <!-- 支付方式 -->
        <div style="margin-bottom: 14px;">
          <label style="display: block; margin-bottom: 5px; font-weight: 500; color: #1d1d1f; font-size: 13px;">支付方式</label>
          <div style="display: flex; gap: 8px;">
            <label id="payTypeAlipay" onclick="selectOpusPayType('alipay_qr')" 
                   style="flex: 1; padding: 9px; border: 2px solid #1677ff; border-radius: 8px; cursor: pointer; text-align: center; background: rgba(22,119,255,0.1);">
              <div style="font-size: 13px; font-weight: 500; color: #1677ff;">支付宝</div>
            </label>
            <label id="payTypeWechat" onclick="selectOpusPayType('wxpay_native')" 
                   style="flex: 1; padding: 9px; border: 2px solid #e5e5ea; border-radius: 8px; cursor: pointer; text-align: center; background: white;">
              <div style="font-size: 13px; font-weight: 500; color: #86868b;">微信支付</div>
            </label>
          </div>
        </div>

        <!-- 购买按钮 -->
        ${autoMode == 1 && cdkeyCount <= 0 
          ? `<button id="opusBuyBtn" disabled style="width: 100%; padding: 13px; background: #c7c7cc; color: white; border: none; border-radius: 10px; cursor: not-allowed; font-size: 15px; font-weight: 600;">库存不足</button>`
          : `<button onclick="createOpusOrder()" id="opusBuyBtn" style="width: 100%; padding: 13px; background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); color: white; border: none; border-radius: 10px; cursor: pointer; font-size: 15px; font-weight: 600;">立即购买 ¥${defaultPrice}</button>`
        }
      </div>
    </div>
  `;

  document.body.appendChild(detailModal);
  if (typeof lucide !== 'undefined') lucide.createIcons();

  // 恢复保存的邮箱
  const savedEmail = localStorage.getItem('opusPurchaseEmail');
  if (savedEmail) {
    const emailInput = document.getElementById('opusPurchaseEmail');
    if (emailInput) emailInput.value = savedEmail;
  }
}

/**
 * 关闭商品详情弹窗（第二级）
 */
function closeProductDetailModal() {
  const modal = document.getElementById('productDetailModal');
  if (modal) modal.remove();
  // 重置优惠券状态
  shopPurchaseState.appliedCoupon = null;
  shopPurchaseState.originalAmount = 0;
  shopPurchaseState.finalAmount = 0;
}

/**
 * 打开图片全屏查看器（支持缩放、拖动、多图切换）
 * @param {number} startIndex - 初始显示的图片索引
 */
function openImageViewer(startIndex = 0) {
  // 移除已有的查看器
  const existing = document.getElementById('imageViewerOverlay');
  if (existing) existing.remove();

  // 从全局变量获取图片列表
  const imgList = window._imgViewerList;
  if (!imgList || imgList.length === 0) return;

  let currentIndex = startIndex;
  let scale = 1;
  let translateX = 0;
  let translateY = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let lastTranslateX = 0;
  let lastTranslateY = 0;

  // 创建最高层遮罩
  const overlay = document.createElement('div');
  overlay.id = 'imageViewerOverlay';
  overlay.style.cssText = 'position: fixed; inset: 0; z-index: 10002; background: rgba(0,0,0,0.85); display: flex; flex-direction: column; align-items: center; justify-content: center; user-select: none;';

  // 顶部工具栏
  const toolbar = document.createElement('div');
  toolbar.style.cssText = 'position: absolute; top: 0; left: 0; right: 0; padding: 12px 16px; display: flex; justify-content: space-between; align-items: center; z-index: 2;';
  toolbar.innerHTML = `
    <div style="color: white; font-size: 13px; opacity: 0.8;">
      <span id="imgViewerCounter">${currentIndex + 1} / ${imgList.length}</span>
      <span id="imgViewerZoom" style="margin-left: 12px;">100%</span>
    </div>
    <div style="display: flex; gap: 8px;">
      <button onclick="document.getElementById('imageViewerOverlay').remove()" 
              style="width: 36px; height: 36px; border-radius: 50%; border: none; background: rgba(255,255,255,0.15); color: white; cursor: pointer; font-size: 18px; display: flex; align-items: center; justify-content: center;" title="关闭">✕</button>
    </div>
  `;
  overlay.appendChild(toolbar);

  // 图片容器（可拖动区域）
  const imgContainer = document.createElement('div');
  imgContainer.style.cssText = 'flex: 1; display: flex; align-items: center; justify-content: center; width: 100%; overflow: hidden; cursor: grab; position: relative;';

  const img = document.createElement('img');
  img.id = 'imgViewerMain';
  img.src = imgList[currentIndex];
  img.style.cssText = 'max-width: 90%; max-height: 80vh; object-fit: contain; border-radius: 8px; transition: none; transform-origin: center center; pointer-events: none;';
  imgContainer.appendChild(img);
  overlay.appendChild(imgContainer);

  // 左右切换按钮（多图时显示）
  if (imgList.length > 1) {
    const prevBtn = document.createElement('button');
    prevBtn.style.cssText = 'position: absolute; left: 16px; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border-radius: 50%; border: none; background: rgba(255,255,255,0.15); color: white; cursor: pointer; font-size: 22px; z-index: 2; display: flex; align-items: center; justify-content: center;';
    prevBtn.innerHTML = '‹';
    prevBtn.title = '上一张';
    prevBtn.onclick = (e) => { e.stopPropagation(); switchImage(-1); };
    overlay.appendChild(prevBtn);

    const nextBtn = document.createElement('button');
    nextBtn.style.cssText = 'position: absolute; right: 16px; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border-radius: 50%; border: none; background: rgba(255,255,255,0.15); color: white; cursor: pointer; font-size: 22px; z-index: 2; display: flex; align-items: center; justify-content: center;';
    nextBtn.innerHTML = '›';
    nextBtn.title = '下一张';
    nextBtn.onclick = (e) => { e.stopPropagation(); switchImage(1); };
    overlay.appendChild(nextBtn);
  }

  // 底部缩放提示
  const tip = document.createElement('div');
  tip.style.cssText = 'position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%); color: rgba(255,255,255,0.5); font-size: 11px; pointer-events: none;';
  tip.textContent = '滚轮缩放 · 拖动平移 · 点击空白关闭';
  overlay.appendChild(tip);

  // 更新图片变换
  function updateTransform() {
    img.style.transform = `translate(${translateX}px, ${translateY}px) scale(${scale})`;
    const zoomEl = document.getElementById('imgViewerZoom');
    if (zoomEl) zoomEl.textContent = `${Math.round(scale * 100)}%`;
  }

  // 切换图片
  function switchImage(direction) {
    currentIndex = (currentIndex + direction + imgList.length) % imgList.length;
    img.src = imgList[currentIndex];
    // 重置缩放和位置
    scale = 1; translateX = 0; translateY = 0;
    updateTransform();
    const counterEl = document.getElementById('imgViewerCounter');
    if (counterEl) counterEl.textContent = `${currentIndex + 1} / ${imgList.length}`;
  }

  // 滚轮缩放
  imgContainer.addEventListener('wheel', (e) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.15 : 0.15;
    const newScale = Math.max(0.2, Math.min(5, scale + delta));
    scale = newScale;
    updateTransform();
  }, { passive: false });

  // 鼠标拖动平移
  imgContainer.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    isDragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    lastTranslateX = translateX;
    lastTranslateY = translateY;
    imgContainer.style.cursor = 'grabbing';
    e.preventDefault();
  });
  document.addEventListener('mousemove', function onMouseMove(e) {
    if (!isDragging) return;
    translateX = lastTranslateX + (e.clientX - dragStartX);
    translateY = lastTranslateY + (e.clientY - dragStartY);
    updateTransform();
  });
  document.addEventListener('mouseup', function onMouseUp() {
    if (isDragging) {
      isDragging = false;
      imgContainer.style.cursor = 'grab';
    }
  });

  // 点击遮罩空白区域关闭（但拖动后不关闭）
  let mouseDownPos = null;
  overlay.addEventListener('mousedown', (e) => {
    mouseDownPos = { x: e.clientX, y: e.clientY };
  });
  overlay.addEventListener('mouseup', (e) => {
    if (!mouseDownPos) return;
    const dx = Math.abs(e.clientX - mouseDownPos.x);
    const dy = Math.abs(e.clientY - mouseDownPos.y);
    // 只有点击未拖动且点击的是遮罩本身时才关闭
    if (dx < 5 && dy < 5 && (e.target === overlay || e.target === imgContainer)) {
      overlay.remove();
    }
    mouseDownPos = null;
  });

  // ESC 键关闭
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', onKeyDown); }
    if (e.key === 'ArrowLeft') switchImage(-1);
    if (e.key === 'ArrowRight') switchImage(1);
  };
  document.addEventListener('keydown', onKeyDown);

  // 清理事件监听（overlay 被移除时）
  const observer = new MutationObserver(() => {
    if (!document.getElementById('imageViewerOverlay')) {
      document.removeEventListener('keydown', onKeyDown);
      observer.disconnect();
    }
  });
  observer.observe(document.body, { childList: true });

  document.body.appendChild(overlay);
}

/**
 * 关闭购买弹窗
 */
function closeOpusPurchaseModal() {
  if (opusPurchaseState.pollingTimer) {
    clearInterval(opusPurchaseState.pollingTimer);
    opusPurchaseState.pollingTimer = null;
  }
  opusPurchaseState.isPolling = false;
  opusPurchaseState.orderNo = null;
  opusPurchaseState.selectedPackageIndex = null;
  const modal = document.getElementById('opusPurchaseModal');
  if (modal) modal.remove();
}

/**
 * 加载商品详情
 */
async function loadOpusProductDetail() {
  const body = document.getElementById('opusPurchaseBody');
  if (!body) return;

  try {
    // 使用 shopApiRequest 获取商品详情（支持备用域名降级）
    const response = await shopApiRequest(`/api/shop/goods/${OPUS_PURCHASE_API.goodsId}`);
    const data = await response.json();

    if (data.code !== 0 || !data.data) {
      body.innerHTML = `<div style="text-align: center; padding: 40px; color: #ff3b30;"><p>商品信息获取失败</p></div>`;
      return;
    }

    const goods = data.data;

    // 检查商品是否已下架（shelf === 1 表示下架，shelf === 0 表示上架）
    if (goods.shelf === 1) {
      body.innerHTML = `
        <div style="padding: 30px; text-align: center;">
          <div style="width: 64px; height: 64px; background: linear-gradient(135deg, #ff9500 0%, #ff6b00 100%); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;">
            <i data-lucide="package-x" style="width: 32px; height: 32px; color: white;"></i>
          </div>
          <h3 style="font-size: 18px; color: #1d1d1f; margin-bottom: 8px;">该商品已售罄</h3>
          <p style="color: #86868b; font-size: 14px; margin-bottom: 24px;">Opus全模型商品暂时缺货，请稍后再试</p>
          <div style="padding: 16px; background: linear-gradient(135deg, rgba(59,130,246,0.1) 0%, rgba(37,99,235,0.1) 100%); border-radius: 12px; border: 2px solid rgba(59,130,246,0.3); margin-bottom: 20px;">
            <div style="display: flex; align-items: center; justify-content: center; margin-bottom: 12px;">
              <i data-lucide="shopping-bag" style="width: 20px; height: 20px; color: #3b82f6; margin-right: 8px;"></i>
              <span style="font-size: 14px; font-weight: 600; color: #3b82f6;">购买账号</span>
            </div>
            <p style="color: #1d1d1f; font-size: 13px; margin: 0 0 8px 0;">您可前往系统设置里的【购买账号】按钮进行购买</p>
            <p style="color: #ff9500; font-size: 12px; margin: 0; font-weight: 500;">⚠️ 请在购买前看清楚温馨提示！</p>
          </div>
          <div style="display: flex; gap: 12px;">
            <button onclick="closeOpusPurchaseModal()" style="flex: 1; padding: 12px; background: #e5e5ea; color: #1d1d1f; border: none; border-radius: 8px; cursor: pointer; font-size: 14px;">关闭</button>
            <button onclick="closeOpusPurchaseModal(); setTimeout(() => { const buyCardBtn = document.getElementById('buy-card-btn'); if(buyCardBtn) buyCardBtn.click(); }, 300);" style="flex: 1; padding: 12px; background: linear-gradient(135deg, #3b82f6 0%, #2563eb 100%); color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600;">前往购买账号</button>
          </div>
        </div>
      `;
      if (typeof lucide !== 'undefined') lucide.createIcons();
      return;
    }
    opusPurchaseState.goodsData = goods;

    let packages = [];
    if (goods.quantity_packages) {
      try { packages = JSON.parse(goods.quantity_packages); } catch (e) { }
    }

    let html = `
      <div style="padding: 10px 0;">
        <div style="text-align: center; margin-bottom: 20px; padding: 16px; background: linear-gradient(135deg, rgba(245,158,11,0.1) 0%, rgba(217,119,6,0.1) 100%); border-radius: 12px;">
          <div style="font-size: 18px; font-weight: 700; color: #1d1d1f; margin-bottom: 4px;">${goods.name}</div>
          <div style="font-size: 14px; color: #86868b;">单价: ¥${goods.price}</div>
        </div>
        <div style="margin-bottom: 20px;">
          <div style="font-weight: 600; margin-bottom: 12px; color: #1d1d1f;">选择购买方式</div>
          <div id="opusOption_single" class="opus-option" onclick="selectOpusPurchaseOption(null)" 
               style="padding: 14px; border: 2px solid #f59e0b; border-radius: 10px; cursor: pointer; margin-bottom: 10px; background: rgba(245,158,11,0.1);">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <div><div style="font-weight: 600; color: #1d1d1f;">买1个</div><div style="font-size: 12px; color: #34c759;">总共100积分，解锁Opus模型无限速！</div></div>
              <div style="font-size: 20px; font-weight: 700; color: #f59e0b;">¥${goods.price}</div>
            </div>
          </div>`;

    packages.forEach((pkg, index) => {
      const tagHtml = pkg.tag ? `<span style="background: ${pkg.tag === 'recommend' ? '#34c759' : '#ff9500'}; color: white; font-size: 10px; padding: 2px 6px; border-radius: 4px; margin-left: 8px;">${pkg.tag === 'recommend' ? '推荐' : '热门'}</span>` : '';
      html += `
          <div id="opusOption_${index}" class="opus-option" onclick="selectOpusPurchaseOption(${index})" 
               style="padding: 14px; border: 2px solid #e5e5ea; border-radius: 10px; cursor: pointer; margin-bottom: 10px; background: white;">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <div><div style="font-weight: 600; color: #1d1d1f;">买${pkg.quantity}个 ${tagHtml}</div><div style="font-size: 12px; color: #34c759;">总共${pkg.quantity * 100}积分，解锁Opus模型无限速！</div></div>
              <div style="font-size: 20px; font-weight: 700; color: #f59e0b;">¥${pkg.price}</div>
            </div>
          </div>`;
    });

    html += `
        </div>
        <div style="margin-bottom: 20px;">
          <label style="display: block; margin-bottom: 8px; font-weight: 500; color: #1d1d1f;">您的邮箱</label>
          <input type="email" id="opusPurchaseEmail" placeholder="用于接收订单信息和账号" 
                 style="width: 100%; padding: 12px; border: 1px solid #e5e5ea; border-radius: 8px; font-size: 14px; box-sizing: border-box;">
        </div>
        <div style="margin-bottom: 20px;">
          <label style="display: block; margin-bottom: 8px; font-weight: 500; color: #1d1d1f;">支付方式</label>
          <div style="display: flex; gap: 10px;">
            <label id="payTypeAlipay" onclick="selectOpusPayType('alipay_qr')" 
                   style="flex: 1; padding: 12px; border: 2px solid #1677ff; border-radius: 8px; cursor: pointer; text-align: center; background: rgba(22,119,255,0.1);">
              <div style="font-size: 13px; font-weight: 500; color: #1677ff;">支付宝</div>
            </label>
            <label id="payTypeWechat" onclick="selectOpusPayType('wxpay_native')" 
                   style="flex: 1; padding: 12px; border: 2px solid #e5e5ea; border-radius: 8px; cursor: pointer; text-align: center; background: white;">
              <div style="font-size: 13px; font-weight: 500; color: #86868b;">微信支付</div>
            </label>
          </div>
        </div>
        <button onclick="createOpusOrder()" id="opusBuyBtn"
                style="width: 100%; padding: 14px; background: linear-gradient(135deg, #f59e0b 0%, #d97706 100%); color: white; border: none; border-radius: 10px; cursor: pointer; font-size: 15px; font-weight: 600;">
          立即购买 ¥${goods.price}
        </button>
      </div>`;

    body.innerHTML = html;
    opusPurchaseState.selectedPackageIndex = null;
    opusPurchaseState.selectedPayType = 'alipay_qr';
    if (typeof lucide !== 'undefined') lucide.createIcons();

    const savedEmail = localStorage.getItem('opusPurchaseEmail');
    if (savedEmail) {
      const emailInput = document.getElementById('opusPurchaseEmail');
      if (emailInput) emailInput.value = savedEmail;
    }
  } catch (error) {
    console.error('加载商品详情失败:', error);
    body.innerHTML = `<div style="text-align: center; padding: 40px; color: #ff3b30;"><p>加载失败: ${error.message}</p><button onclick="loadOpusProductDetail()" style="margin-top: 16px; padding: 8px 16px; background: #f59e0b; color: white; border: none; border-radius: 8px; cursor: pointer;">重试</button></div>`;
  }
}

/**
 * 选择购买选项
 */
function selectOpusPurchaseOption(packageIndex) {
  shopPurchaseState.selectedPackageIndex = packageIndex;
  document.querySelectorAll('.opus-option').forEach(el => { el.style.borderColor = '#e5e5ea'; el.style.background = 'white'; });
  const selectedId = packageIndex === null ? 'opusOption_single' : `opusOption_${packageIndex}`;
  const selectedEl = document.getElementById(selectedId);
  if (selectedEl) { selectedEl.style.borderColor = '#f59e0b'; selectedEl.style.background = 'rgba(245,158,11,0.1)'; }

  // 切换套餐时清除已应用的优惠券（因为金额变了）
  if (shopPurchaseState.appliedCoupon) {
    removeCoupon();
  }

  // 更新购买按钮价格
  updateBuyButtonPrice();
}

/**
 * 选择支付方式
 */
function selectOpusPayType(payType) {
  opusPurchaseState.selectedPayType = payType;
  const alipayEl = document.getElementById('payTypeAlipay');
  const wechatEl = document.getElementById('payTypeWechat');
  if (payType === 'alipay_qr') {
    alipayEl.style.borderColor = '#1677ff'; alipayEl.style.background = 'rgba(22,119,255,0.1)'; alipayEl.querySelector('div').style.color = '#1677ff';
    wechatEl.style.borderColor = '#e5e5ea'; wechatEl.style.background = 'white'; wechatEl.querySelector('div').style.color = '#86868b';
  } else {
    wechatEl.style.borderColor = '#07c160'; wechatEl.style.background = 'rgba(7,193,96,0.1)'; wechatEl.querySelector('div').style.color = '#07c160';
    alipayEl.style.borderColor = '#e5e5ea'; alipayEl.style.background = 'white'; alipayEl.querySelector('div').style.color = '#86868b';
  }
}

/**
 * 创建订单
 */
async function createOpusOrder() {
  const emailInput = document.getElementById('opusPurchaseEmail');
  const email = emailInput ? emailInput.value.trim() : '';
  if (!email) { showCustomAlert('请输入邮箱地址', 'warning'); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showCustomAlert('请输入有效的邮箱地址', 'warning'); return; }
  localStorage.setItem('opusPurchaseEmail', email);

  // 【关键】在 closeProductDetailModal 之前快照优惠券状态。
  // closeProductDetailModal() 内部会重置 shopPurchaseState.appliedCoupon / finalAmount，
  // 如果不快照，后面读到的 appliedCoupon 会是 null，导致 coupon_codes 不传，
  // 后端按原价创建订单（这就是优惠券“看似生效但支付原价”的真正根因）。
  const snapshotCoupon = shopPurchaseState.appliedCoupon;
  const snapshotFinalAmount = parseFloat(shopPurchaseState.finalAmount);

  // 关闭详情弹窗，在主弹窗中显示下单状态
  closeProductDetailModal();
  const body = document.getElementById('opusPurchaseBody');
  if (!body) return;
  body.innerHTML = `<div style="display: flex; flex-direction: column; justify-content: center; align-items: center; padding: 40px;"><i data-lucide="loader" class="spin-animation" style="width: 32px; height: 32px; color: #f59e0b;"></i><span style="margin-top: 12px; color: #86868b;">正在创建订单...</span></div>`;
  if (typeof lucide !== 'undefined') lucide.createIcons();

  // 网络错误自动重试 1 次：订单在卡网后端可能已创建成功，但前端因响应超时/非JSON 误判为失败。
  // 重试可能产生重复的 weizhifu 订单，但 10 分钟后会自动过期，干扰较小；避免了“在后台已存在却提示使用者说没创建”的坚硄流失场景。
  const MAX_RETRY = 1;
  let lastError = null;
  for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
    // 更新等待文案：首次正常走字，重试时明说“网络波动自动重试中”
    body.innerHTML = attempt > 0
      ? `<div style="display: flex; flex-direction: column; justify-content: center; align-items: center; padding: 40px;"><i data-lucide="loader" class="spin-animation" style="width: 32px; height: 32px; color: #ff9500;"></i><span style="margin-top: 12px; color: #86868b;">网络波动，正在自动重试...</span></div>`
      : `<div style="display: flex; flex-direction: column; justify-content: center; align-items: center; padding: 40px;"><i data-lucide="loader" class="spin-animation" style="width: 32px; height: 32px; color: #f59e0b;"></i><span style="margin-top: 12px; color: #86868b;">正在创建订单...</span></div>`;
    if (typeof lucide !== 'undefined') lucide.createIcons();
    if (attempt > 0) await new Promise(r => setTimeout(r, 800)); // 延迟 800ms 等网络恢复

    try {
      const goods = shopPurchaseState.goodsData;
      const orderParams = { goods_id: shopPurchaseState.selectedProductId || goods.id, goods_num: 1, account: email };
      if (opusPurchaseState.selectedPackageIndex !== null) {
        orderParams.selected_package_index = opusPurchaseState.selectedPackageIndex;
        const packages = JSON.parse(goods.quantity_packages);
        if (packages[opusPurchaseState.selectedPackageIndex]) orderParams.goods_num = packages[opusPurchaseState.selectedPackageIndex].quantity;
      }

      // 传递优惠券码（使用闭包快照，避免受 closeProductDetailModal 清空影响）
      if (snapshotCoupon) {
        // 后端 /api/order/create 仅识别 coupon_codes（数组），其余字段是历史兼容兜底
        orderParams.coupon_codes = [snapshotCoupon.code];
        orderParams.coupon_code = snapshotCoupon.code;
        orderParams.codes = [snapshotCoupon.code];
      }

      const response = await shopApiRequest('/api/order/create', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(orderParams), timeout: 15000
      });
      const result = await response.json();
      if (result.code !== 0) throw new Error(result.message || '创建订单失败');

      // 优惠券生效校验：本地显示的折后价必须与服务端订单实际金额一致（精度 0.01 元）
      // 不一致 = 优惠券在服务端未生效（不达门槛 / 券失效 / 后端字段不识别等）
      // 必须拦下，避免用户在 UI 显示折后却实付原价的状态下被闷头扣款
      if (snapshotCoupon) {
        const expectedFinal = snapshotFinalAmount;
        const serverMoney = parseFloat(result.data.money);
        if (Number.isFinite(serverMoney) && Number.isFinite(expectedFinal)
            && Math.abs(serverMoney - expectedFinal) > 0.01) {
          console.error('[积分购买] 优惠券在服务端未生效，已拦截付款:', {
            coupon_code: snapshotCoupon.code,
            local_final_amount: expectedFinal,
            server_money: serverMoney,
            server_applied_coupons: result.data.applied_coupons || [],
            server_discount_amount: result.data.discount_amount,
            order_no: result.data.order_no
          });
          const couponCode = snapshotCoupon.code;
          const lastProductId = shopPurchaseState.selectedProductId;
          // 暂存服务端订单数据：订单已经创建（status=weizhifu，10 分钟内有效），
          // 用户若选择「按原价继续支付」可直接复用，不需要重新下单
          shopPurchaseState.pendingOrderData = result.data;
          shopPurchaseState.pendingEmail = email;
          // 立即清空已应用的券状态，避免后续误用
          shopPurchaseState.appliedCoupon = null;
          shopPurchaseState.originalAmount = 0;
          shopPurchaseState.finalAmount = 0;
          shopPurchaseState.orderNo = null;
          body.innerHTML = `
            <div style="text-align: center; padding: 32px 24px;">
              <div style="width: 56px; height: 56px; background: rgba(255,149,0,0.12); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;">
                <i data-lucide="alert-triangle" style="width: 28px; height: 28px; color: #ff9500;"></i>
              </div>
              <h3 style="font-size: 18px; color: #1d1d1f; margin-bottom: 10px;">优惠券未生效</h3>
              <p style="color: #86868b; font-size: 13px; line-height: 1.7; margin-bottom: 4px;">优惠券 <strong style="color: #1d1d1f;">${couponCode}</strong> 下单时未通过服务端校验</p>
              <p style="color: #86868b; font-size: 13px; line-height: 1.7; margin-bottom: 4px;">显示折后 <span style="text-decoration: line-through;">¥${expectedFinal.toFixed(2)}</span>　实际订单 <strong style="color: #ff3b30;">¥${serverMoney.toFixed(2)}</strong></p>
              <p style="color: #86868b; font-size: 12px; line-height: 1.6; margin-bottom: 20px;">为避免你被原价扣款，已暂停付款。请选择下一步：</p>
              <div style="display: flex; flex-direction: column; gap: 10px; max-width: 320px; margin: 0 auto;">
                <button onclick="continueOpusOriginalPrice()" style="padding: 11px 18px; background: #f59e0b; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 500;">
                  按 ¥${serverMoney.toFixed(2)} 原价继续支付
                </button>
                <button onclick="showProductDetailModal(${lastProductId})" style="padding: 11px 18px; background: white; color: #1d1d1f; border: 1px solid #d2d2d7; border-radius: 8px; cursor: pointer; font-size: 14px;">
                  返回重新选择套餐或更换优惠券
                </button>
                <button onclick="renderShopContent()" style="padding: 11px 18px; background: transparent; color: #86868b; border: none; cursor: pointer; font-size: 13px;">
                  取消
                </button>
              </div>
            </div>
          `;
          if (typeof lucide !== 'undefined') lucide.createIcons();
          return; // 优惠券未生效分支，完全退出
        }
      }

      shopPurchaseState.orderNo = result.data.order_no;
      await createOpusPayment(result.data, email);
      return; // 成功，完全退出
    } catch (error) {
      lastError = error;
      const msg = String(error.message || '');
      // 网络类错误识别：卡网后端 v9.7.7 的错误文案字样 + 本地双通道失败 + 通用网络关键字
      const isNetworkIssue = /服务器繁忙|通信失败|响应超时|响应异常|响应格式异常|网络请求超时|网络|timeout|NETWORK_BOTH_FAILED|Failed to fetch|aborted/i.test(msg);
      if (isNetworkIssue && attempt < MAX_RETRY) {
        console.log(`[积分购买] 订单创建失败(第${attempt + 1}次, 网络错误), 即将自动重试:`, msg);
        continue; // 进入下一次 for 迭代
      }
      break; // 达到重试上限 或 非网络错误，退出循环走错误展示
    }
  }

  // 走到这里说明重试后仍失败，或一开始就是业务错误
  console.error('创建订单失败:', lastError);
  const lastProductId = shopPurchaseState.selectedProductId;
  const msg = String(lastError?.message || '未知错误');
  const isNetwork = /服务器繁忙|通信失败|响应超时|响应异常|网络|timeout|NETWORK_BOTH_FAILED|fetch|aborted/i.test(msg);
  if (isNetwork) {
    // 友好提示：告知用户这是网络波动而非无法购买，避免流失客户
    body.innerHTML = `
      <div style="text-align: center; padding: 40px 24px;">
        <div style="width: 56px; height: 56px; background: rgba(255,149,0,0.12); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;">
          <i data-lucide="wifi-off" style="width: 28px; height: 28px; color: #ff9500;"></i>
        </div>
        <h3 style="font-size: 17px; color: #1d1d1f; margin-bottom: 10px;">网络波动，请稍后再试</h3>
        <p style="color: #86868b; font-size: 13px; line-height: 1.7; margin-bottom: 6px;">已自动重试一次仍未成功，这是偶发的网络抖动。</p>
        <p style="color: #86868b; font-size: 13px; line-height: 1.7; margin-bottom: 20px;">过几秒再点击购买通常就能成功。</p>
        <button onclick="showProductDetailModal(${lastProductId})" style="padding: 11px 28px; background: #f59e0b; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 500;">我再试一次</button>
      </div>`;
    if (typeof lucide !== 'undefined') lucide.createIcons();
  } else {
    // 业务错误（商品不存在/账号被限制/优惠券无效等）：展示具体原因让用户知道怎么办
    body.innerHTML = `<div style="text-align: center; padding: 40px; color: #ff3b30;"><p>创建订单失败</p><p style="font-size: 12px; margin-top: 8px;">${msg}</p><button onclick="showProductDetailModal(${lastProductId})" style="margin-top: 16px; padding: 8px 16px; background: #f59e0b; color: white; border: none; border-radius: 8px; cursor: pointer;">返回重试</button></div>`;
  }
}

/**
 * 优惠券服务端未生效时的兜底支付：用服务端订单实际金额继续支付
 * 触发场景：createOpusOrder 检测到本地折后价与服务端 money 不一致，
 *           已暂停付款；用户在弹窗中选择"按原价继续支付"。
 * 订单已创建（status=weizhifu，10 分钟内有效），直接用暂存的 pendingOrderData
 * 调起 createOpusPayment 即可，无需重新下单。
 */
async function continueOpusOriginalPrice() {
  const orderData = shopPurchaseState.pendingOrderData;
  const email = shopPurchaseState.pendingEmail;
  if (!orderData || !email) {
    showCustomAlert('订单数据已失效，请重新下单', 'error');
    return;
  }
  // 立即清理暂存，避免重复触发
  shopPurchaseState.pendingOrderData = null;
  shopPurchaseState.pendingEmail = null;
  shopPurchaseState.orderNo = orderData.order_no;
  console.log('[积分购买] 用户选择按服务端原价继续支付:', orderData.order_no, '￥', orderData.money);
  await createOpusPayment(orderData, email);
}
window.continueOpusOriginalPrice = continueOpusOriginalPrice;

/**
 * 创建支付
 * 优化：先渲染支付页面框架（金额+订单号+二维码loading），再异步获取二维码
 */
async function createOpusPayment(orderData, email) {
  const body = document.getElementById('opusPurchaseBody');
  if (!body) return;

  // 清理旧的轮询状态，确保新的轮询能正确启动
  if (shopPurchaseState.pollingTimer) {
    clearInterval(shopPurchaseState.pollingTimer);
    shopPurchaseState.pollingTimer = null;
  }
  shopPurchaseState.isPolling = false;

  const payTypeName = shopPurchaseState.selectedPayType === 'wxpay_native' ? '微信' : '支付宝';

  // 【关键优化】立即渲染支付页面框架，二维码区域先显示 loading
  body.innerHTML = `
    <div style="padding: 10px 0;">
      <div style="text-align: center; margin-bottom: 20px;">
        <div style="font-size: 14px; color: #86868b;">订单金额</div>
        <div style="font-size: 32px; font-weight: 700; color: #f59e0b; margin: 8px 0;">¥${orderData.money}</div>
        <div style="font-size: 12px; color: #86868b;">订单号: ${orderData.order_no}</div>
      </div>
      <div id="opusQrcodeContainer" style="text-align: center; margin-bottom: 20px;">
        <div style="display: inline-block; padding: 20px; background: white; border-radius: 12px; box-shadow: 0 4px 12px rgba(0,0,0,0.1);">
          <div id="opusQrcodeLoading" style="width: 180px; height: 180px; display: flex; flex-direction: column; align-items: center; justify-content: center;">
            <i data-lucide="loader" class="spin-animation" style="width: 28px; height: 28px; color: #f59e0b;"></i>
            <span style="margin-top: 8px; font-size: 12px; color: #86868b;">正在生成付款码...</span>
          </div>
          <canvas id="opusPaymentQrcode" style="width: 180px; height: 180px; display: none;"></canvas>
        </div>
        <p style="font-size: 13px; color: #86868b; margin-top: 12px;">请使用${payTypeName}扫码支付</p>
      </div>
      <div id="opusPaymentStatus" style="text-align: center; padding: 12px; background: rgba(245,158,11,0.1); border-radius: 8px; margin-bottom: 16px;">
        <span style="color: #f59e0b;">正在生成支付二维码...</span>
      </div>
      <div style="display: flex; gap: 12px;">
        <button onclick="renderShopContent()" style="flex: 1; padding: 12px; background: #e5e5ea; color: #1d1d1f; border: none; border-radius: 8px; cursor: pointer; font-size: 14px;">取消</button>
        <button onclick="checkOpusPaymentManually()" style="flex: 1; padding: 12px; background: #34c759; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px;">我已支付</button>
      </div>
    </div>`;
  if (typeof lucide !== 'undefined') lucide.createIcons();

  // 异步获取支付二维码（带重试）
  const MAX_RETRY = 1;
  let lastError = null;
  for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
    if (attempt > 0) {
      const statusEl = document.getElementById('opusPaymentStatus');
      if (statusEl) statusEl.innerHTML = '<span style="color: #ff9500;">网络波动，正在自动重试...</span>';
      await new Promise(r => setTimeout(r, 800));
    }

    try {
      const payResponse = await shopApiRequest('/api/pay/create', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order_no: orderData.order_no, pay_type: shopPurchaseState.selectedPayType || 'alipay_qr' }),
        timeout: 15000
      });
      const payResult = await payResponse.json();
      if (payResult.code !== 0) throw new Error(payResult.message || '创建支付失败');

      const payUrl = payResult.data.qr_code || payResult.data.pay_url;
      shopPurchaseState.payUrl = payUrl;

      // 隐藏 loading，显示二维码
      const loadingEl = document.getElementById('opusQrcodeLoading');
      const canvas = document.getElementById('opusPaymentQrcode');
      if (loadingEl) loadingEl.style.display = 'none';
      if (canvas) {
        canvas.style.display = 'block';
        if (typeof QRCode !== 'undefined') {
          QRCode.toCanvas(canvas, payUrl, { width: 180, margin: 2, color: { dark: '#1d1d1f', light: '#ffffff' } }, (err) => { if (err) console.error('生成二维码失败:', err); });
        }
      }

      // 更新状态文案
      const statusEl = document.getElementById('opusPaymentStatus');
      if (statusEl) statusEl.innerHTML = '<span style="color: #f59e0b;">等待支付中...</span>';

      startOpusPaymentPolling(orderData.order_no, email);
      return; // 成功
    } catch (error) {
      lastError = error;
      const msg = String(error.message || '');
      const isNetworkIssue = /服务器繁忙|通信失败|响应超时|响应异常|响应格式异常|网络请求超时|网络|timeout|NETWORK_BOTH_FAILED|Failed to fetch|aborted/i.test(msg);
      if (isNetworkIssue && attempt < MAX_RETRY) {
        console.log(`[积分购买] 支付创建失败(第${attempt + 1}次, 网络错误), 即将自动重试:`, msg);
        continue;
      }
      break;
    }
  }

  // 重试后仍失败：在已有的支付页面框架上显示错误
  console.error('创建支付失败:', lastError);
  const loadingEl = document.getElementById('opusQrcodeLoading');
  if (loadingEl) {
    loadingEl.innerHTML = `
      <i data-lucide="wifi-off" style="width: 28px; height: 28px; color: #ff3b30;"></i>
      <span style="margin-top: 8px; font-size: 12px; color: #ff3b30;">二维码加载失败</span>
      <button onclick="createOpusPayment(${JSON.stringify(orderData).replace(/"/g, '&quot;')}, '${email}')"
              style="margin-top: 8px; padding: 4px 12px; background: #f59e0b; color: white; border: none; border-radius: 6px; cursor: pointer; font-size: 12px;">重试</button>`;
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }
  const statusEl = document.getElementById('opusPaymentStatus');
  if (statusEl) {
    const msg = String(lastError?.message || '未知错误');
    const isNetwork = /服务器繁忙|通信失败|响应超时|响应异常|网络|timeout|NETWORK_BOTH_FAILED|fetch|aborted/i.test(msg);
    statusEl.innerHTML = isNetwork
      ? '<span style="color: #ff9500;">网络波动导致二维码加载失败，请点击上方重试</span>'
      : `<span style="color: #ff3b30;">支付创建失败: ${msg}</span>`;
  }
}

/**
 * 手动检查支付状态（点击"我已支付"）
 */
async function checkOpusPaymentManually() {
  const statusEl = document.getElementById('opusPaymentStatus');
  if (statusEl) statusEl.innerHTML = '<span style="color: #f59e0b;">正在主动查询支付状态...</span>';

  console.log('🔘 [积分购买] 用户点击"我已支付", 主动查询订单:', shopPurchaseState.orderNo);

  try {
    // 主动查询：/api/pay/status 会让卡网转发到支付后端实时查询，即使支付回调失败
    // 也能感知到支付成功（避免依赖被动回调导致漏单）
    const statusResp = await shopApiRequest(`/api/pay/status/${shopPurchaseState.orderNo}`);
    const statusResult = await statusResp.json();

    console.log('📡 [积分购买] 主动查询结果:', JSON.stringify(statusResult));

    if (statusResult.code === 0 && statusResult.data) {
      const actualStatus = statusResult.data.status;
      const isPaid = statusResult.data.paid === true || PAID_STATUSES.includes(actualStatus);
      console.log(`📦 [积分购买] 当前状态: "${actualStatus}", paid=${statusResult.data.paid}`);

      if (isPaid) {
        console.log('✅ [积分购买] 主动查询检测到支付成功！状态:', actualStatus);
        // 停止自动轮询
        if (shopPurchaseState.pollingTimer) {
          clearInterval(shopPurchaseState.pollingTimer);
          shopPurchaseState.isPolling = false;
        }
        // 取完整订单数据（含卡密/auto 等字段）展示发货结果
        const email = localStorage.getItem('opusPurchaseEmail') || '';
        // 自动发货商品（auto=1）且 daifahuo：卡密可能还没分配，轮询等待
        const isAutoGoods = shopPurchaseState.goodsData?.auto === 1;
        if (isAutoGoods && actualStatus === 'daifahuo') {
          const statusEl = document.getElementById('opusPaymentStatus');
          if (statusEl) statusEl.innerHTML = '<span style="color: #f59e0b;">支付成功，正在等待系统发货...</span>';
          await waitForCdkeysAndShow(shopPurchaseState.orderNo, email, statusEl);
        } else {
          // 非自动发货 或 已 success：直接查订单展示
          try {
            const orderResp = await shopApiRequest(`/api/order/${shopPurchaseState.orderNo}`);
            const orderResult = await orderResp.json();
            if (orderResult.code === 0 && orderResult.data) {
              showOpusPurchaseSuccess(orderResult.data, email);
            } else {
              showOpusPurchaseSuccess({ ...statusResult.data, order_no: shopPurchaseState.orderNo }, email);
            }
          } catch (e) {
            console.error('❌ [积分购买] 取完整订单失败，使用基础状态兑仁展示:', e);
            showOpusPurchaseSuccess({ ...statusResult.data, order_no: shopPurchaseState.orderNo }, email);
          }
        }
      } else if (actualStatus === 'yiguoqi') {
        if (statusEl) statusEl.innerHTML = '<span style="color: #ff3b30;">订单已过期，请重新下单</span>';
      } else {
        // 显示实际状态帮助用户和开发者诊断问题
        console.log(`⏳ [积分购买] 订单未支付，当前状态: "${actualStatus}"`);
        if (statusEl) statusEl.innerHTML = `<span style="color: #ff9500;">暂未检测到支付(状态:${actualStatus})，请确认已完成支付</span>`;
      }
    } else {
      console.warn('⚠️ [积分购买] 查询返回异常:', statusResult);
      if (statusEl) statusEl.innerHTML = '<span style="color: #ff3b30;">查询失败，请稍后重试</span>';
    }
  } catch (error) {
    console.error('❌ [积分购买] 主动查询支付状态失败:', error);
    if (statusEl) statusEl.innerHTML = '<span style="color: #ff3b30;">网络错误，请稍后重试</span>';
  }
}



/**
 * 渲染「正在等待系统分配账号」的等待视图
 * 由 startOpusPaymentPolling 和 waitForCdkeysAndShow 共用，保证用户全程感知
 * 提供「后台继续」按钮：用户可关闭弹窗，软件后台继续轮询并在卡密到账后自动入库
 *
 * @param {number} elapsedSeconds - 已等待秒数（仅用于 UI 显示，可选）
 */
function renderOpusWaitingForCdkeys(elapsedSeconds) {
  const body = document.getElementById('opusPurchaseBody');
  if (!body) return;
  // 已经在等待视图就只更新计数，避免重复渲染
  const existingCounter = document.getElementById('cdkeyWaitCount');
  if (existingCounter) {
    if (typeof elapsedSeconds === 'number') {
      existingCounter.textContent = `已等待 ${elapsedSeconds} 秒，请稍候...`;
    }
    return;
  }
  body.innerHTML = `
    <div style="padding: 40px; text-align: center;">
      <i data-lucide="loader" class="spin-animation" style="width: 32px; height: 32px; color: #f59e0b;"></i>
      <p style="margin-top: 12px; color: #1d1d1f; font-weight: 600;">支付成功！</p>
      <p style="font-size: 13px; color: #86868b; margin-top: 8px;">正在等待系统分配账号，请稍候...</p>
      <p id="cdkeyWaitCount" style="font-size: 12px; color: #86868b; margin-top: 4px;">${typeof elapsedSeconds === 'number' ? `已等待 ${elapsedSeconds} 秒` : ''}</p>
      <button onclick="moveOpusOrderToBackground()" style="margin-top: 24px; padding: 10px 24px; background: #f5f5f7; color: #1d1d1f; border: 1px solid #d2d2d7; border-radius: 8px; cursor: pointer; font-size: 13px;">后台继续等待</button>
      <p style="font-size: 11px; color: #86868b; margin-top: 8px;">点击后弹窗将关闭，软件会在后台继续等待并自动入库账号</p>
    </div>`;
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

/**
 * 把当前前台等待中的订单交给后台跟踪器，关闭弹窗
 * 用户在「正在等待系统分配账号」视图点击「后台继续等待」按钮时调用
 * 后台跟踪器拿到 cdkeys 会自动入库并 showCustomAlert 通知用户
 */
function moveOpusOrderToBackground() {
  const orderNo = shopPurchaseState.orderNo;
  if (!orderNo) {
    console.warn('[Opus后台继续] 当前没有进行中的订单，直接关闭弹窗');
    closeOpusPurchaseModal();
    return;
  }
  const email = localStorage.getItem('opusPurchaseEmail') || '';
  console.log(`[Opus后台继续] 移交订单 ${orderNo} 给后台跟踪器`);
  // 启动后台跟踪（内部已有去重保护，重复启动会被跳过）
  startOpusBackgroundOrderTracker(orderNo, email);
  // 关闭弹窗：closeOpusPurchaseModal 内部会清掉前台 setInterval，避免前后台重复轮询
  closeOpusPurchaseModal();
  // 提示用户已成功转后台
  if (typeof showCustomAlert === 'function') {
    showCustomAlert(`订单 ${orderNo} 已转入后台等待，账号到账后会自动入库`, 'info');
  }
}

/**
 * 自动发货商品等待卡密分配的专用轮询
 * 场景：手动点「我已支付」时调用（checkOpusPaymentManually）
 *       自动轮询 startOpusPaymentPolling 内部已经统一处理等待逻辑，不会调本函数
 *
 * 等待原则（用户诉求）：
 *   - 必须拿到 cdkeys 才算成功，不允许提前弹「系统正在处理发货」兜底卡片
 *   - 等待上限 30 分钟，超时也不切换到兜底卡片，仅在 UI 上提示异常
 *   - 检测到卡网把订单降级为手动发货（auto 从 1 变 0）→ 切到手动发货分支
 *   - 检测到 refunded/yiguoqi 终态 → 切到对应错误卡片
 *
 * @param {string} orderNo - 订单号
 * @param {string} email - 用户邮箱
 * @param {HTMLElement|null} statusEl - 状态提示元素（可选）
 */
async function waitForCdkeysAndShow(orderNo, email, statusEl) {
  const MAX_WAIT = 600;       // 最多等待 600 次（600 × 3 秒 = 30 分钟）
  const WAIT_INTERVAL = 3000; // 每 3 秒查一次
  // 显示统一的等待视图
  renderOpusWaitingForCdkeys(0);

  for (let i = 1; i <= MAX_WAIT; i++) {
    await new Promise(r => setTimeout(r, WAIT_INTERVAL));
    renderOpusWaitingForCdkeys(i * 3);

    try {
      const orderResp = await shopApiRequest(`/api/order/${orderNo}`);
      const orderResult = await orderResp.json();
      if (orderResult.code === 0 && orderResult.data) {
        const cdkeys = orderResult.data.cdkeys || [];
        const orderStatus = orderResult.data.status;
        const orderAuto = orderResult.data.auto;
        console.log(`📦 [等卡密] 第${i}次查询: status=${orderStatus}, auto=${orderAuto}, cdkeys=${cdkeys.length}`);
        // 终态失败（refunded/yiguoqi）：立即停止等待，进入对应错误卡片
        if (TERMINAL_FAIL_STATUSES.includes(orderStatus)) {
          console.warn(`🛑 [等卡密] 订单进入终态 ${orderStatus}，停止等待`);
          showOpusPurchaseSuccess(orderResult.data, email);
          return;
        }
        // 卡密已到：自动入库（cdkeys 才是事实真相，不光看 status）
        if (cdkeys.length > 0) {
          console.log('✅ [等卡密] 卡密已到！自动导入中...');
          showOpusPurchaseSuccess(orderResult.data, email);
          return;
        }
        // 卡网把订单降级为手动发货（库存不足时卡网会自动切 auto=0）
        if (orderAuto === 0) {
          console.log('📧 [等卡密] 卡网将订单降级为手动发货');
          showOpusPurchaseSuccess(orderResult.data, email);
          return;
        }
        // 其他状态（daifahuo/shipping/yifahuo/success 但 cdkeys=[]）：继续等待
      }
    } catch (e) {
      // 网络抖动等良性错误，下一轮自动重试
      console.warn(`⚠️ [等卡密] 第${i}次查询失败:`, e && e.message || e);
    }
  }

  // 30 分钟超时仍未拿到卡密：在等待视图上更新异常提示
  // 不切换到兜底卡片（避免用户错误地认为已经"完成"了）
  console.warn('⏱️ [等卡密] 等待超时（30分钟），仍未拿到卡密');
  const body = document.getElementById('opusPurchaseBody');
  if (body) {
    body.innerHTML = `
      <div style="padding: 40px; text-align: center;">
        <i data-lucide="alert-triangle" style="width: 32px; height: 32px; color: #ff9500;"></i>
        <p style="margin-top: 12px; color: #1d1d1f; font-weight: 600;">卡密分配异常</p>
        <p style="font-size: 13px; color: #86868b; margin-top: 8px;">订单 ${orderNo} 已支付成功，但 30 分钟内卡网未完成发货。</p>
        <p style="font-size: 13px; color: #86868b; margin-top: 4px;">请稍后前往 <a href="javascript:void(0)" onclick="window.ipcRenderer.invoke('open-external-url', 'https://shop.wfpromax.xyz/')" style="color: #007aff; text-decoration: underline;">订单页面</a> 查看，或联系客服处理。</p>
        <button onclick="closeOpusPurchaseModal()" style="margin-top: 20px; padding: 10px 24px; background: #007aff; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px;">关闭</button>
      </div>`;
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }
}

function startOpusPaymentPolling(orderNo, email) {
  // 清理可能残留的定时器，遵循轮询状态重置规则
  if (shopPurchaseState.pollingTimer) {
    clearInterval(shopPurchaseState.pollingTimer);
    shopPurchaseState.pollingTimer = null;
  }

  shopPurchaseState.isPolling = true;
  let pollCount = 0;
  console.log('🔄 [积分购买] 启动支付主动轮询，订单号:', orderNo);
  shopPurchaseState.pollingTimer = setInterval(async () => {
    pollCount++;
    console.log(`🔄 [积分购买] 第 ${pollCount} 次主动轮询...`);
    if (pollCount > PAYMENT_POLL_MAX_COUNT) {
      // 30 分钟仍未拿到卡密：在等待视图上更新异常提示，不切换到兜底卡片
      console.log('⏱️ [积分购买] 轮询超时（30分钟），停止轮询');
      clearInterval(shopPurchaseState.pollingTimer);
      shopPurchaseState.isPolling = false;
      const body = document.getElementById('opusPurchaseBody');
      // 仅在仍处于等待视图时才覆盖（避免覆盖用户已看到的成功/终态卡片）
      if (body && document.getElementById('cdkeyWaitCount')) {
        body.innerHTML = `
          <div style="padding: 40px; text-align: center;">
            <i data-lucide="alert-triangle" style="width: 32px; height: 32px; color: #ff9500;"></i>
            <p style="margin-top: 12px; color: #1d1d1f; font-weight: 600;">卡密分配异常</p>
            <p style="font-size: 13px; color: #86868b; margin-top: 8px;">订单 ${orderNo} 已支付成功，但 30 分钟内卡网未完成发货。</p>
            <p style="font-size: 13px; color: #86868b; margin-top: 4px;">请稍后前往 <a href="javascript:void(0)" onclick="window.ipcRenderer.invoke('open-external-url', 'https://shop.wfpromax.xyz/')" style="color: #007aff; text-decoration: underline;">订单页面</a> 查看，或联系客服处理。</p>
            <button onclick="closeOpusPurchaseModal()" style="margin-top: 20px; padding: 10px 24px; background: #007aff; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px;">关闭</button>
          </div>`;
        if (typeof lucide !== 'undefined') lucide.createIcons();
      }
      return;
    }
    try {
      // 主动查询：/api/pay/status 会让卡网转发到支付后端实时查询，即使支付回调失败
      // 也能在几秒内感知支付成功（原来依赖被动回调，回调失败时要等漏单检测定时任务兑仁）
      const statusResp = await shopApiRequest(`/api/pay/status/${orderNo}`);
      const statusResult = await statusResp.json();
      console.log(`📡 [积分购买] 第 ${pollCount} 次主动查询:`, JSON.stringify(statusResult));
      if (statusResult.code === 0 && statusResult.data) {
        const status = statusResult.data.status;
        const isPaid = statusResult.data.paid === true || PAID_STATUSES.includes(status);
        console.log(`📦 [积分购买] 订单状态: "${status}", paid=${statusResult.data.paid}`);
        if (isPaid) {
          // 已支付：必须查完整订单数据看 cdkeys 是否到位
          // 不能根据 status (daifahuo/shipping/yifahuo/success) 单独判定完成，
          // 因为卡网状态机有「status 已变 success 但 cdkeys 数组还没就绪」的极短服务端时间窗
          const isAutoGoods = shopPurchaseState.goodsData?.auto === 1;
          try {
            const orderResp = await shopApiRequest(`/api/order/${orderNo}`);
            const orderResult = await orderResp.json();
            const orderCdkeys = orderResult?.data?.cdkeys || [];
            const orderStatus = orderResult?.data?.status || status;
            const orderAuto = orderResult?.data?.auto;
            console.log(`📦 [积分购买] 已支付检查: orderStatus=${orderStatus}, orderAuto=${orderAuto}, cdkeys=${orderCdkeys.length}`);

            // 终态失败：refunded/yiguoqi 立即停止
            if (TERMINAL_FAIL_STATUSES.includes(orderStatus)) {
              console.warn(`🛑 [积分购买] 订单进入终态 ${orderStatus}，停止轮询`);
              clearInterval(shopPurchaseState.pollingTimer);
              shopPurchaseState.isPolling = false;
              showOpusPurchaseSuccess(orderResult.data, email);
              return;
            }

            // 卡密已到：自动入库（无论 status 是什么，cdkeys 才是事实真相）
            if (orderCdkeys.length > 0) {
              console.log('✅ [积分购买] 卡密已到！');
              clearInterval(shopPurchaseState.pollingTimer);
              shopPurchaseState.isPolling = false;
              showOpusPurchaseSuccess(orderResult.data, email);
              return;
            }

            // 自动发货商品被卡网降级为手动发货（库存不足时卡网会自动切 auto=0）
            if (isAutoGoods && orderAuto === 0) {
              console.log('📧 [积分购买] 卡网将订单降级为手动发货');
              clearInterval(shopPurchaseState.pollingTimer);
              shopPurchaseState.isPolling = false;
              showOpusPurchaseSuccess(orderResult.data, email);
              return;
            }

            // 非自动发货商品（auto=0/2/3）但 cdkeys=[]：直接展示原本的发货卡片（手动发货等）
            if (!isAutoGoods) {
              console.log(`✅ [积分购买] 非自动发货商品，进入成功流程。状态: ${orderStatus}`);
              clearInterval(shopPurchaseState.pollingTimer);
              shopPurchaseState.isPolling = false;
              showOpusPurchaseSuccess(orderResult.data, email);
              return;
            }

            // 自动发货商品 + cdkeys 还没到 → 不停止轮询，UI 切换到等待动画继续等
            console.log('⏳ [积分购买] 卡密未到，继续等待...');
            renderOpusWaitingForCdkeys(pollCount);
          } catch (e) {
            // 查订单失败：网络抖动等良性错误，下一轮自动重试
            console.warn('⚠️ [积分购买] 查订单失败，继续等待:', e && e.message || e);
          }
        }
        else if (TERMINAL_FAIL_STATUSES.includes(status)) {
          // 终态失败（refunded=已退款 / yiguoqi=已过期）：停止轮询并提示用户
          console.log(`❌ [积分购买] 订单进入终态: ${status}`);
          clearInterval(shopPurchaseState.pollingTimer);
          shopPurchaseState.isPolling = false;
          const statusEl = document.getElementById('opusPaymentStatus');
          if (statusEl) {
            const tip = status === 'refunded' ? '订单已退款，请检查支付账单' : '订单已过期，请重新下单';
            statusEl.innerHTML = `<span style="color: #ff3b30;">${tip}</span>`;
          }
        }
      } else {
        console.warn('⚠️ [积分购买] 查询返回异常:', statusResult);
      }
    } catch (e) { console.error('❌ [积分购买] 主动查询订单状态失败:', e); }
  }, PAYMENT_POLL_INTERVAL_MS);
}


/**
 * 把卡网返回的 cdkeys 自动入库到账号管理（含 Token/积分自动获取）
 * cdkey 期望格式：邮箱[空格/制表符]密码
 * 抽成独立函数便于前台 showOpusPurchaseSuccess 与后台 startOpusBackgroundOrderTracker 共用
 *
 * 「账号已存在」处理策略：
 *   - 不算失败，计入 updatedCount
 *   - 若卡网返回的密码与本地不同，调 update-account-password 同步为最新（卡网密码总是权威）
 *   - 调 auto-login-and-refresh 刷一遍 Token/积分
 *
 * @param {string[]} cdkeys - 卡密数组
 * @param {string} [source='Opus购买'] - 账号分组名
 * @returns {Promise<{successCount:number, updatedCount:number, failCount:number, nonAccountCount:number}>}
 *   successCount: 新增成功数
 *   updatedCount: 已存在并更新成功数
 *   failCount: 真正入库失败数（出错需要告知用户）
 *   nonAccountCount: cdkey 不是「邮箱+密码」格式的数量（不作为失败，允许是激活码/链接/其他卡密类型）
 */
async function importOpusCdkeysToAccountManager(cdkeys, source = 'Opus购买') {
  if (!Array.isArray(cdkeys) || cdkeys.length === 0) {
    return { successCount: 0, updatedCount: 0, failCount: 0, nonAccountCount: 0 };
  }
  let successCount = 0;
  let updatedCount = 0;
  let failCount = 0;
  let nonAccountCount = 0;
  // 宽松的邮箱校验正则：用于判别 cdkey 第一段是否邮箱
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // 预读现有账号列表，便于「已存在」时定位本地账号 ID
  let existingAccounts = [];
  try {
    const listResult = await window.ipcRenderer.invoke('get-accounts');
    if (listResult && Array.isArray(listResult.accounts)) {
      existingAccounts = listResult.accounts;
    }
  } catch (e) {
    console.warn('[Opus入库] 预读账号列表失败:', e);
  }
  const findExisting = (email) => {
    const norm = (email || '').toLowerCase().trim();
    return existingAccounts.find(a => a && a.email && a.email.toLowerCase().trim() === norm);
  };

  // ===== 内部 helper：把万法识号识别出的单个 email+password 对入库 =====
  // 闭包共用 successCount / updatedCount / failCount（让上层统一统计）
  // 复用现有 add-account + auto-login-and-refresh + 已存在/密码不一致 → update-password 流程
  const _importOneOmniEmailPassword = async (em, pwd) => {
    const addResult = await window.ipcRenderer.invoke('add-account', {
      email: em, password: pwd, group: source
    });
    let accountForRefresh = null;
    if (addResult && addResult.success) {
      successCount++;
      accountForRefresh = addResult.account;
      console.log(`[Opus入库·万法] ✓ ${em} 新增成功`);
    } else {
      const errMsg = (addResult && addResult.error) || '';
      if (/已存在/.test(errMsg)) {
        const existing = findExisting(em);
        if (!existing) { failCount++; return; }
        if (existing.password !== pwd) {
          try { await window.ipcRenderer.invoke('update-account-password', { accountId: existing.id, newPassword: pwd }); } catch (_) {}
          console.log(`[Opus入库·万法] ${em} 已更新本地密码为最新值`);
        }
        updatedCount++;
        accountForRefresh = { ...existing, password: pwd };
      } else {
        failCount++;
        console.error(`[Opus入库·万法] ${em} 添加失败:`, errMsg);
        return;
      }
    }
    if (accountForRefresh) {
      try {
        await window.ipcRenderer.invoke('auto-login-and-refresh', {
          email: accountForRefresh.email, password: accountForRefresh.password || pwd,
          accountId: accountForRefresh.id, getToken: true, getCredits: true
        });
      } catch (_) { /* 自动登录失败不阻断入库 */ }
    }
  };

  // ===== 内部 helper：把万法识号识别出的单个 GitHub 三段式账号入库 =====
  // username → email 字段，附带 totpSecret；Token 获取走主进程的 GitHub OAuth
  const _importOneOmniGithubAccount = async (username, pwd, totpSecret) => {
    const addResult = await window.ipcRenderer.invoke('add-account', {
      email: username, password: pwd, totpSecret: totpSecret, group: source
    });
    let accountForRefresh = null;
    if (addResult && addResult.success) {
      successCount++;
      accountForRefresh = addResult.account;
      console.log(`[Opus入库·万法] ✓ ${username} GitHub账号新增成功`);
    } else {
      const errMsg = (addResult && addResult.error) || '';
      if (/已存在/.test(errMsg)) {
        const existing = findExisting(username);
        if (!existing) { failCount++; return; }
        // 更新密码和 totpSecret
        if (existing.password !== pwd || existing.totpSecret !== totpSecret) {
          try { await window.ipcRenderer.invoke('update-account-password', { accountId: existing.id, newPassword: pwd }); } catch (_) {}
          // 更新 totpSecret 需要额外调用 update-account
          try { await window.ipcRenderer.invoke('update-account', { id: existing.id, totpSecret: totpSecret }); } catch (_) {}
          console.log(`[Opus入库·万法] ${username} 已更新本地密码和TOTP密钥`);
        }
        updatedCount++;
        accountForRefresh = { ...existing, password: pwd, totpSecret: totpSecret };
      } else {
        failCount++;
        console.error(`[Opus入库·万法] ${username} GitHub账号添加失败:`, errMsg);
        return;
      }
    }
    if (accountForRefresh) {
      try {
        await window.ipcRenderer.invoke('auto-login-and-refresh', {
          email: accountForRefresh.email || username, password: accountForRefresh.password || pwd,
          totpSecret: totpSecret,
          accountId: accountForRefresh.id, getToken: true, getCredits: true
        });
      } catch (_) { /* 自动登录失败不阻断入库 */ }
    }
  };

  // ===== 内部 helper：把万法识号识别出的单个 token 按子类型分流入库 =====
  // session/auth1: 直接 add-account-by-session-token（主进程会反查 email）
  // refresh: 先 refreshFirebaseToken 拿到 idToken，再 add-account-by-session-token
  // hintEmail: 邮箱+Token 标签配对场景下，用户明示的 email。传给主进程作为备注，不依赖反查
  const _importOneOmniToken = async (token, hintEmail = '') => {
    const tk = (token || '').trim();
    if (!tk) { failCount++; return; }
    const parser = (typeof window !== 'undefined' && window.AccountTextParser) || null;
    const sub = parser && typeof parser.classifyToken === 'function' ? parser.classifyToken(tk) : 'unknown';

    // session token / auth1 token: 主进程统一处理
    if (sub === 'session' || sub === 'auth1') {
      try {
        const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
          sessionToken: tk, email: hintEmail || '', group: source
        });
        if (result && result.success) {
          const exist = findExisting(result.account?.email);
          if (exist) { updatedCount++; } else { successCount++; }
          console.log(`[Opus入库·万法] ✓ ${result.account?.email || '未知'} ${sub === 'session' ? 'Session' : 'Auth1'} 导入成功`);
        } else {
          failCount++;
          console.error(`[Opus入库·万法] Token 导入失败:`, result?.error);
        }
      } catch (e) {
        failCount++;
        console.error(`[Opus入库·万法] Token 导入异常:`, e);
      }
      return;
    }

    // refresh token / JWT: 先刷新拿 idToken
    if (sub === 'refresh') {
      try {
        const AccountLoginClass = require('./js/accountLogin');
        const accountLogin = new AccountLoginClass();
        const refreshResult = await accountLogin.refreshFirebaseToken(tk);
        if (!refreshResult || !refreshResult.idToken) {
          failCount++;
          console.error(`[Opus入库·万法] Refresh Token 刷新后无 idToken`);
          return;
        }
        const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
          sessionToken: refreshResult.idToken, email: hintEmail || '', group: source
        });
        if (result && result.success) {
          const exist = findExisting(result.account?.email);
          if (exist) { updatedCount++; } else { successCount++; }
          console.log(`[Opus入库·万法] ✓ ${result.account?.email || '未知'} Refresh 导入成功`);
        } else {
          failCount++;
          console.error(`[Opus入库·万法] Refresh 入库失败:`, result?.error);
        }
      } catch (e) {
        failCount++;
        console.error(`[Opus入库·万法] Refresh 流程异常:`, e);
      }
      return;
    }

    // 未知子类型 token：宽松兜底走 session token IPC，让主进程尝试反查
    try {
      const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
        sessionToken: tk, email: hintEmail || '', group: source
      });
      if (result && result.success) {
        const exist = findExisting(result.account?.email);
        if (exist) { updatedCount++; } else { successCount++; }
        console.log(`[Opus入库·万法] ✓ ${result.account?.email || '未知'} 未知 Token 兜底导入成功`);
      } else {
        failCount++;
        console.error(`[Opus入库·万法] 未知 Token 导入失败:`, result?.error);
      }
    } catch (e) {
      failCount++;
      console.error(`[Opus入库·万法] 未知 Token 异常:`, e);
    }
  };

  for (let i = 0; i < cdkeys.length; i++) {
    const cdkey = cdkeys[i];
    try {
      const trimmed = (cdkey || '').trim();
      if (!trimmed) {
        nonAccountCount++;
        continue;
      }

      // ========== 万法识号 v2.7 优先解析（自动识别多种格式） ==========
      // 一个 cdkey 内可能包含多账号/多 token，万法识号会扁平化展开后逐个入库
      // 解析为空才回退到下方原 5 类型分支（保留旧行为兜底）
      if (typeof window !== 'undefined' && window.AccountTextParser && typeof window.AccountTextParser.parseAccountText === 'function') {
        try {
          const omniParsed = window.AccountTextParser.parseAccountText(trimmed);
          const accs = (omniParsed && omniParsed.accounts) || [];
          const tks = (omniParsed && omniParsed.tokens) || [];
          const pairs = (omniParsed && omniParsed.tokenPairs) || [];
          const ghAccs = (omniParsed && omniParsed.githubAccounts) || [];
          if (accs.length > 0 || tks.length > 0 || pairs.length > 0 || ghAccs.length > 0) {
            console.log(`[Opus入库·万法] cdkey #${i + 1} 解析: ${accs.length} 账号 + ${ghAccs.length} GitHub账号 + ${tks.length} token + ${pairs.length} pair`);
            for (const a of accs) {
              await _importOneOmniEmailPassword(a.email, a.password);
            }
            for (const g of ghAccs) {
              await _importOneOmniGithubAccount(g.username, g.password, g.totpSecret);
            }
            for (const p of pairs) {
              // 邮箱+Token 标签配对：把 email 传给 IPC 作为备注
              await _importOneOmniToken(p.token, p.email);
            }
            for (const tk of tks) {
              await _importOneOmniToken(tk);
            }
            continue;
          }
        } catch (omniErr) {
          console.warn(`[Opus入库·万法] cdkey #${i + 1} 解析异常，回退原逻辑:`, omniErr && omniErr.message);
        }
      }

      // ========== 智能识别 cdkey 类型（兜底原逻辑） ==========

      // 类型 1：Devin Session Token（直接走 add-account-by-session-token IPC）
      if (trimmed.startsWith('devin-session-token$')) {
        console.log(`[Opus入库] #${i + 1} 识别为 Session Token`);
        const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
          sessionToken: trimmed,
          email: '',
          group: source
        });
        if (result && result.success) {
          // 检查是否已存在（覆盖更新）
          const existAcc = findExisting(result.account?.email);
          if (existAcc) {
            updatedCount++;
          } else {
            successCount++;
          }
          console.log(`[Opus入库] ✓ ${result.account?.email || '未知'} Token 导入成功`);
        } else {
          failCount++;
          console.error(`[Opus入库] Token 导入失败:`, result?.error);
        }
        continue;
      }

      // 类型 2：Auth1 Token（走 add-account-by-session-token IPC，主进程自动交换）
      if (trimmed.startsWith('auth1_') && trimmed.length >= 20 && !trimmed.includes(' ') && !trimmed.includes('@')) {
        console.log(`[Opus入库] #${i + 1} 识别为 Auth1 Token`);
        const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
          sessionToken: trimmed,
          email: '',
          group: source
        });
        if (result && result.success) {
          const existAcc = findExisting(result.account?.email);
          if (existAcc) {
            updatedCount++;
          } else {
            successCount++;
          }
          console.log(`[Opus入库] ✓ ${result.account?.email || '未知'} Auth1 导入成功`);
        } else {
          failCount++;
          console.error(`[Opus入库] Auth1 导入失败:`, result?.error);
        }
        continue;
      }

      // 类型 3：带标签的配对格式（可能多行合并在一个 cdkey 里，如 "邮箱：xxx\nToken：auth1_xxx"）
      const emailLabelMatch = trimmed.match(/(?:邮箱|email|mail|账号|account|用户名|username)\s*[：:]\s*([^\s\n]+)/i);
      const tokenLabelMatch = trimmed.match(/(?:token|令牌|密钥|session[_\s]?token|auth[_\s]?token)\s*[：:]\s*([^\s\n]+)/i);
      const passLabelMatch  = trimmed.match(/(?:密码|password|pass|pwd)\s*[：:]\s*([^\s\n]+)/i);

      if (emailLabelMatch && tokenLabelMatch) {
        // 邮箱+Token 配对
        const labelEmail = emailLabelMatch[1].trim();
        const labelToken = tokenLabelMatch[1].trim();
        console.log(`[Opus入库] #${i + 1} 识别为标签配对: 邮箱=${labelEmail}, Token=${labelToken.substring(0, 20)}...`);
        const result = await window.ipcRenderer.invoke('add-account-by-session-token', {
          sessionToken: labelToken,
          email: labelEmail,
          group: source
        });
        if (result && result.success) {
          const existAcc = findExisting(result.account?.email || labelEmail);
          if (existAcc) { updatedCount++; } else { successCount++; }
          console.log(`[Opus入库] ✓ ${result.account?.email || labelEmail} 标签配对导入成功`);
        } else {
          failCount++;
          console.error(`[Opus入库] ${labelEmail} 标签配对导入失败:`, result?.error);
        }
        continue;
      }

      if (emailLabelMatch && passLabelMatch) {
        // 邮箱+密码 标签配对
        const labelEmail = emailLabelMatch[1].trim();
        const labelPass = passLabelMatch[1].trim();
        console.log(`[Opus入库] #${i + 1} 识别为标签配对: 邮箱=${labelEmail}, 密码=***`);
        // 走传统 add-account + auto-login 流程
        const addResult = await window.ipcRenderer.invoke('add-account', {
          email: labelEmail, password: labelPass, group: source
        });
        let accountForRefresh = null;
        if (addResult && addResult.success) {
          successCount++;
          accountForRefresh = addResult.account;
        } else {
          const errMsg = (addResult && addResult.error) || '';
          if (/已存在/.test(errMsg)) {
            const existing = findExisting(labelEmail);
            if (existing) {
              if (existing.password !== labelPass) {
                try { await window.ipcRenderer.invoke('update-account-password', { accountId: existing.id, newPassword: labelPass }); } catch (_) {}
              }
              updatedCount++;
              accountForRefresh = { ...existing, password: labelPass };
            } else { failCount++; continue; }
          } else { failCount++; continue; }
        }
        if (accountForRefresh) {
          try {
            await window.ipcRenderer.invoke('auto-login-and-refresh', {
              email: accountForRefresh.email, password: accountForRefresh.password || labelPass,
              accountId: accountForRefresh.id, getToken: true, getCredits: true
            });
          } catch (_) {}
        }
        continue;
      }

      // 类型 4：传统格式 email password（空格/Tab 分隔）
      const parts = trimmed.split(/\s+/);
      if (parts.length >= 2 && emailRegex.test(parts[0])) {
        const accountEmail = parts[0];
        const accountPassword = parts.slice(1).join(' '); // 密码可能含空格（虽然罕见）

        const addResult = await window.ipcRenderer.invoke('add-account', {
          email: accountEmail,
          password: accountPassword,
          group: source
        });

        // accountForRefresh: 后续调 auto-login-and-refresh 用的目标账号
        let accountForRefresh = null;

        if (addResult && addResult.success) {
          successCount++;
          accountForRefresh = addResult.account;
        } else {
          const errMsg = (addResult && addResult.error) || '';
          const isAlreadyExists = /已存在/.test(errMsg);
          if (isAlreadyExists) {
            const existing = findExisting(accountEmail);
            if (!existing) {
              failCount++;
              console.error(`[Opus入库] ${accountEmail} 标记已存在但本地未找到，跳过`);
              continue;
            }
            if (existing.password !== accountPassword) {
              try {
                const updResult = await window.ipcRenderer.invoke('update-account-password', {
                  accountId: existing.id,
                  newPassword: accountPassword
                });
                if (updResult && updResult.success) {
                  console.log(`[Opus入库] ${accountEmail} 已更新本地密码为卡网最新值`);
                } else {
                  console.warn(`[Opus入库] ${accountEmail} 更新本地密码失败:`, updResult && updResult.error);
                }
              } catch (e) {
                console.warn(`[Opus入库] ${accountEmail} 更新本地密码异常:`, e);
              }
            } else {
              console.log(`[Opus入库] ${accountEmail} 已存在且密码一致，仅刷新Token/积分`);
            }
            updatedCount++;
            accountForRefresh = { ...existing, password: accountPassword };
          } else {
            failCount++;
            console.error(`[Opus入库] ${accountEmail} 添加失败:`, errMsg);
            continue;
          }
        }

        // 自动登录拿 Token/积分
        if (accountForRefresh) {
          try {
            const autoLoginResult = await window.ipcRenderer.invoke('auto-login-and-refresh', {
              email: accountForRefresh.email,
              password: accountForRefresh.password || accountPassword,
              accountId: accountForRefresh.id,
              getToken: true,
              getCredits: true
            });
            if (autoLoginResult && autoLoginResult.success) {
              console.log(`[Opus入库] ✓ ${accountEmail} 已获取Token和积分`);
            } else {
              console.warn(`[Opus入库] ⚠ ${accountEmail} 入库成功但获取Token/积分失败`);
            }
          } catch (autoGetError) {
            console.warn(`[Opus入库] ⚠ ${accountEmail} 自动获取异常:`, autoGetError);
          }
        }
        continue;
      }

      // 类型 5：单行邮箱（email:password 或 email----password 分隔符格式）
      const emailSepMatch = trimmed.match(/^([A-Za-z0-9._+\-]+@[A-Za-z0-9\-]+(?:\.[A-Za-z0-9\-]+)*\.[A-Za-z]{2,})/);
      if (emailSepMatch) {
        const em = emailSepMatch[1];
        const rest = trimmed.slice(em.length).replace(/^[\-:,;\s\t]+/, '').trim();
        if (rest) {
          console.log(`[Opus入库] #${i + 1} 识别为邮箱+分隔符密码: ${em}`);
          const addResult = await window.ipcRenderer.invoke('add-account', {
            email: em, password: rest, group: source
          });
          if (addResult && addResult.success) {
            successCount++;
            try { await window.ipcRenderer.invoke('auto-login-and-refresh', { email: em, password: rest, accountId: addResult.account?.id, getToken: true, getCredits: true }); } catch (_) {}
          } else if (/已存在/.test(addResult?.error || '')) {
            updatedCount++;
            const existing = findExisting(em);
            if (existing) { try { await window.ipcRenderer.invoke('auto-login-and-refresh', { email: em, password: rest, accountId: existing.id, getToken: true, getCredits: true }); } catch (_) {} }
          } else {
            failCount++;
          }
          continue;
        }
      }

      // 其他：无法识别的卡密（激活码/链接/其他）
      nonAccountCount++;
      console.warn('[Opus入库] cdkey 非账号格式，跳过入库:', cdkey);
    } catch (error) {
      failCount++;
      console.error('[Opus入库] 处理账号失败:', error);
    }
  }

  // 入库后刷新账号列表（同步插件）
  if ((successCount > 0 || updatedCount > 0) && typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
    try {
      await AccountManager.loadAccounts();
      if (AccountManager.autoSyncToPlugin) await AccountManager.autoSyncToPlugin();
    } catch (e) {
      console.warn('[Opus入库] 刷新账号列表失败:', e);
    }
  }
  return { successCount, updatedCount, failCount, nonAccountCount };
}


// 后台订单跟踪器映射：订单号 → setInterval 句柄
// 用于「用户关闭购买弹窗后，软件仍在后台等待卡密」场景
const _opusBgOrderTrackers = new Map();

/**
 * 启动后台订单跟踪：用户关闭购买弹窗后，软件继续按 10 秒/次、最多 30 分钟轮询订单
 * 检测到卡密 → 自动入库 + showCustomAlert 通知
 * 检测到 refunded/yiguoqi → 停止轮询 + 提示
 * 同一订单号重复启动会被忽略，避免并发跟踪同一单
 *
 * @param {string} orderNo - 订单号
 * @param {string} email - 用户邮箱（仅记录日志用）
 */
function startOpusBackgroundOrderTracker(orderNo, email) {
  if (!orderNo) return;
  if (_opusBgOrderTrackers.has(orderNo)) {
    console.log(`[后台订单跟踪] ${orderNo} 已在跟踪中，跳过重复启动`);
    return;
  }
  console.log(`[后台订单跟踪] 启动: ${orderNo}, email=${email}`);

  const POLL_INTERVAL_MS = 10000; // 每 10 秒查一次
  const MAX_POLL_COUNT = 180;     // 最多 180 次 = 30 分钟（与前台等待时长一致）
  let pollCount = 0;

  const stop = () => {
    const h = _opusBgOrderTrackers.get(orderNo);
    if (h) {
      clearInterval(h);
      _opusBgOrderTrackers.delete(orderNo);
      console.log(`[后台订单跟踪] 停止: ${orderNo}`);
    }
  };

  const handle = setInterval(async () => {
    pollCount++;
    if (pollCount > MAX_POLL_COUNT) {
      console.log(`[后台订单跟踪] ${orderNo} 已轮询 ${MAX_POLL_COUNT} 次（30分钟）仍未发货，停止`);
      stop();
      // 超时通知用户
      if (typeof showCustomAlert === 'function') {
        showCustomAlert(`订单 ${orderNo} 30 分钟内未完成发货，请前往订单页面查看或联系客服`, 'warning');
      }
      return;
    }
    try {
      const orderResp = await shopApiRequest(`/api/order/${orderNo}`);
      const orderResult = await orderResp.json();
      if (!orderResult || orderResult.code !== 0 || !orderResult.data) return;

      const cdkeys = orderResult.data.cdkeys || [];
      const orderStatus = orderResult.data.status;
      console.log(`[后台订单跟踪] 第${pollCount}次 ${orderNo}: status=${orderStatus}, cdkeys=${cdkeys.length}`);

      // 终态失败：停止 + 通知
      if (TERMINAL_FAIL_STATUSES.includes(orderStatus)) {
        const tip = orderStatus === 'refunded' ? '已退款' : '已过期';
        console.warn(`[后台订单跟踪] ${orderNo} 进入终态 ${orderStatus}，停止跟踪`);
        stop();
        if (typeof showCustomAlert === 'function') {
          showCustomAlert(`订单 ${orderNo} ${tip}，未能自动入库`, 'warning');
        }
        return;
      }

      // 卡密就绪 或 完成态：自动入库 + 通知
      if (cdkeys.length > 0 || COMPLETED_STATUSES.includes(orderStatus)) {
        if (cdkeys.length === 0) {
          // 完成态但 cdkeys 为空（服务端返回延迟），等下一轮再查
          console.warn(`[后台订单跟踪] ${orderNo} 状态=${orderStatus} 但 cdkeys 为空，等下一轮`);
          return;
        }
        console.log(`[后台订单跟踪] ${orderNo} 卡密已到，开始自动入库`);
        stop(); // 先停轮询防止入库期间重复触发
        try {
          const result = await importOpusCdkeysToAccountManager(cdkeys, 'Opus购买');
          // 拼通知文案：区分 新增/更新/失败/非账号类 四类计数
          const ok = result.successCount + result.updatedCount;
          const nonAcc = result.nonAccountCount || 0;
          const detailParts = [];
          if (result.successCount > 0) detailParts.push(`${result.successCount} 新增`);
          if (result.updatedCount > 0) detailParts.push(`${result.updatedCount} 更新`);
          if (result.failCount > 0) detailParts.push(`${result.failCount} 失败`);
          // 选择消息与等级
          let msg, level;
          if (ok === 0 && nonAcc > 0 && result.failCount === 0) {
            // 全是非账号类卡密：友好提示用户查邮件，不报失败
            msg = `订单 ${orderNo} 已收到 ${nonAcc} 个卡密，请注意查收邮件`;
            level = 'info';
          } else if (ok > 0) {
            const tail = nonAcc > 0 ? `，另有 ${nonAcc} 个非账号卡密请查收邮件` : '';
            msg = `订单 ${orderNo} 已自动入库 ${ok} 个账号（${detailParts.join('、')}）${tail}`;
            level = result.failCount > 0 ? 'warning' : 'success';
          } else {
            msg = `订单 ${orderNo} 入库失败（${detailParts.join('、')}）`;
            level = 'error';
          }
          console.log(`[后台订单跟踪] ${msg}`);
          if (typeof showCustomAlert === 'function') {
            showCustomAlert(msg, level);
          }
        } catch (e) {
          console.error(`[后台订单跟踪] ${orderNo} 入库异常:`, e);
          if (typeof showCustomAlert === 'function') {
            showCustomAlert(`订单 ${orderNo} 自动入库失败，请手动处理`, 'error');
          }
        }
      }
    } catch (e) {
      // 网络抖动等：忽略本次，下一轮继续
      console.warn(`[后台订单跟踪] 第${pollCount}次查询失败:`, e && e.message || e);
    }
  }, POLL_INTERVAL_MS);

  _opusBgOrderTrackers.set(orderNo, handle);
}


async function showOpusPurchaseSuccess(orderData, email) {
  const body = document.getElementById('opusPurchaseBody');
  if (!body) return;

  const cdkeys = orderData.cdkeys || [];
  // auto 字段：订单数据优先（卡网可能在创建订单时把 auto=1 降级为 auto=0，订单才是事实真相）
  const goodsAuto = shopPurchaseState.goodsData?.auto;
  const orderAuto = orderData.auto;
  const autoValue = orderAuto !== undefined ? orderAuto : goodsAuto;

  // 判断发货类型：
  //   有卡密 → 自动发货成功
  //   无卡密 + auto=0 → 真正的手动发货商品（24h 发邮箱）
  //   无卡密 + auto=1 + daifahuo → 自动发货商品但卡密尚未分配（不应走手动发货分支！）
  const hasCardKeys = cdkeys.length > 0;
  const isManualDelivery = !hasCardKeys && autoValue === 0;
  console.log('📦 [支付成功] 发货类型判断: goodsAuto=', goodsAuto, 'orderAuto=', orderAuto, 'cdkeys=', cdkeys.length, '有卡密=', hasCardKeys, '手动发货=', isManualDelivery, 'autoValue=', autoValue, 'status=', orderData.status);

  // 如果是手动发货，显示提示信息
  if (isManualDelivery) {
    body.innerHTML = `
      <div style="padding: 20px 0; text-align: center;">
        <div style="width: 64px; height: 64px; background: linear-gradient(135deg, #34c759 0%, #30d158 100%); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;"><i data-lucide="check" style="width: 32px; height: 32px; color: white;"></i></div>
        <h3 style="font-size: 20px; color: #1d1d1f; margin-bottom: 8px;">支付成功！</h3>
        <p style="color: #86868b; font-size: 14px; margin-bottom: 24px;">订单号: ${orderData.order_no}</p>
        <div style="padding: 20px; background: linear-gradient(135deg, rgba(255,149,0,0.1) 0%, rgba(255,159,10,0.1) 100%); border-radius: 12px; border: 2px solid rgba(255,149,0,0.3); margin-bottom: 20px;">
          <div style="display: flex; align-items: center; justify-content: center; margin-bottom: 12px;">
            <i data-lucide="mail" style="width: 24px; height: 24px; color: #ff9500; margin-right: 8px;"></i>
            <h4 style="font-size: 16px; font-weight: 600; color: #ff9500; margin: 0;">请注意查收您的邮箱！</h4>
          </div>
          <p style="color: #1d1d1f; font-size: 14px; margin: 0;">该商品会在 <strong style="color: #ff9500;">24小时内</strong> 由系统自动发货到您的下单邮箱，请耐心等待并查收：</p>
          <p style="color: #007aff; font-size: 15px; font-weight: 600; margin: 8px 0 0 0;">${email}</p>
        </div>
        <div style="padding: 16px; background: #f5f5f7; border-radius: 8px; text-align: left; margin-bottom: 20px;">
          <p style="font-size: 13px; color: #86868b; margin: 0 0 8px 0;">💡 温馨提示：</p>
          <ul style="margin: 0; padding-left: 20px; color: #1d1d1f; font-size: 13px;">
            <li style="margin-bottom: 4px;">请检查邮箱的垃圾邮件文件夹</li>
            <li style="margin-bottom: 4px;">收到账号后请尽快使用</li>
            <li>如有问题请联系客服</li>
          </ul>
        </div>
        <button onclick="closeOpusPurchaseModal()" style="width: 100%; padding: 12px; background: #34c759; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600;">知道了</button>
      </div>`;
    if (typeof lucide !== 'undefined') lucide.createIcons();
    return;
  }

  // 如果有账号，先自动添加到账号管理（复用 importOpusCdkeysToAccountManager helper）
  if (cdkeys.length > 0) {
    body.innerHTML = `
      <div style="padding: 40px; text-align: center;">
        <i data-lucide="loader" class="spin-animation" style="width: 32px; height: 32px; color: #f59e0b;"></i>
        <p style="margin-top: 12px; color: #86868b;">正在自动添加账号到账号管理...</p>
        <p style="font-size: 12px; color: #86868b; margin-top: 8px;">共 ${cdkeys.length} 个账号</p>
      </div>`;
    if (typeof lucide !== 'undefined') lucide.createIcons();

    // 走 helper 完成 add-account + auto-login-and-refresh + 刷新账号列表；接收真实计数用于后续 UI
    var importResult = await importOpusCdkeysToAccountManager(cdkeys, 'Opus购买');
  }

  // 根据 helper 返回的真实计数生成顶部横幅文案（区分 添加/更新/失败/非账号类）
  // importResult 仅在 cdkeys.length>0 分支被赋值，其他场景下为 undefined
  function buildSummaryBanner(r) {
    if (!r || (r.successCount === 0 && r.updatedCount === 0 && r.failCount === 0 && (!r.nonAccountCount || r.nonAccountCount === 0))) return '';
    const ok = r.successCount + r.updatedCount;
    const nonAcc = r.nonAccountCount || 0;
    const total = ok + r.failCount;
    let mainColor = '#34c759', bg = 'rgba(52,199,89,0.1)', icon = '✓';
    let title = '';
    let subtitle = '';
    if (r.failCount === 0) {
      // 没有真正失败：分别处理「全是账号」「全是非账号」「混合」
      if (ok === 0 && nonAcc > 0) {
        // 全是非账号格式卡密（激活码/链接/其他卡密）：友好提示用户查看下方卡密详情
        mainColor = '#007aff'; bg = 'rgba(0,122,255,0.08)'; icon = 'ℹ';
        title = `已收到 ${nonAcc} 个卡密`;
        subtitle = '该商品非账号类，请查看下方卡密信息或注意查收邮件';
      } else if (nonAcc === 0) {
        // 全是账号成功（新增 + 更新）
        if (r.updatedCount === 0) {
          title = `已自动添加 ${r.successCount} 个账号到账号管理`;
        } else if (r.successCount === 0) {
          title = `${r.updatedCount} 个账号已在列表中，已同步最新密码`;
        } else {
          title = `已入库 ${ok} 个账号（${r.successCount} 新增、${r.updatedCount} 更新）`;
        }
        subtitle = '并已自动获取Token和积分';
      } else {
        // 混合：部分账号 + 部分非账号卡密
        title = `已入库 ${ok} 个账号`;
        subtitle = `另有 ${nonAcc} 个非账号类卡密，请查看下方信息或注意查收邮件`;
      }
    } else if (ok > 0) {
      // 部分成功部分失败（这里的失败是真正的入库失败，非账号格式不算）
      mainColor = '#ff9500'; bg = 'rgba(255,149,0,0.1)'; icon = '⚠';
      const parts = [];
      if (r.successCount > 0) parts.push(`${r.successCount} 新增`);
      if (r.updatedCount > 0) parts.push(`${r.updatedCount} 更新`);
      title = `入库 ${ok}/${total}（${parts.join('、')}）`;
      const subParts = [`${r.failCount} 个失败`];
      if (nonAcc > 0) subParts.push(`另有 ${nonAcc} 个非账号类卡密`);
      subtitle = subParts.join('，') + '，详情请查看下方信息或联系客服';
    } else {
      // 全部失败
      mainColor = '#ff3b30'; bg = 'rgba(255,59,48,0.1)'; icon = '✗';
      title = `${r.failCount} 个账号入库失败`;
      subtitle = '请检查控制台日志或联系客服';
    }
    return `<div style="padding: 12px; background: ${bg}; border-radius: 8px; margin-bottom: 20px;"><p style="color: ${mainColor}; font-size: 14px; margin: 0;">${icon} ${title}</p><p style="color: #86868b; font-size: 12px; margin: 4px 0 0 0;">${subtitle}</p></div>`;
  }
  const summaryBannerHtml = buildSummaryBanner(typeof importResult !== 'undefined' ? importResult : null);

  // 显示成功界面：根据订单状态决定账号信息区文案与是否启动后台跟踪
  let accountsHtml = '';
  const orderStatus = orderData.status;
  if (cdkeys.length > 0) {
    accountsHtml = cdkeys.map((key, i) => `<div style="padding: 12px; background: #f5f5f7; border-radius: 8px; margin-bottom: 8px; font-family: monospace; word-break: break-all;"><div style="font-size: 12px; color: #86868b; margin-bottom: 4px;">账号 ${i + 1}</div><div style="color: #1d1d1f;">${key}</div></div>`).join('');
  } else if (TERMINAL_FAIL_STATUSES.includes(orderStatus)) {
    // 终态：订单已退款 / 已过期 → 不启动后台轮询，直接告知用户
    const isRefunded = orderStatus === 'refunded';
    accountsHtml = `<div style="padding: 12px; background: rgba(255,59,48,0.1); border-radius: 8px; color: #ff3b30;">${isRefunded ? '订单已退款，请检查支付账单' : '订单已过期，请重新下单'}</div>`;
  } else if (autoValue === 1) {
    // 防御性兑底：正常路径下 auto=1 商品会在 startOpusPaymentPolling/waitForCdkeysAndShow 内部一直等到 cdkeys 出现才会调本函数，
    // 到这里说明调用方传了异常数据，明确提示用户而不是假装「正在处理发货」
    accountsHtml = `<div style="padding: 12px; background: rgba(255,59,48,0.1); border-radius: 8px; color: #ff3b30;">订单状态异常：卡网未返回账号。请前往 <a href="javascript:void(0)" onclick="window.ipcRenderer.invoke('open-external-url', 'https://shop.wfpromax.xyz/')" style="color: #007aff; text-decoration: underline;">订单页面</a> 查看或联系客服。</div>`;
  } else {
    accountsHtml = `<div style="padding: 12px; background: rgba(255,149,0,0.1); border-radius: 8px; color: #ff9500;">账号将通过邮件发送至 ${email}</div>`;
  }

  body.innerHTML = `
    <div style="padding: 20px 0; text-align: center;">
      <div style="width: 64px; height: 64px; background: linear-gradient(135deg, #34c759 0%, #30d158 100%); border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; margin-bottom: 16px;"><i data-lucide="check" style="width: 32px; height: 32px; color: white;"></i></div>
      <h3 style="font-size: 20px; color: #1d1d1f; margin-bottom: 8px;">支付成功！</h3>
      <p style="color: #86868b; font-size: 14px; margin-bottom: 24px;">订单号: ${orderData.order_no}</p>
      ${summaryBannerHtml}
      <div style="text-align: left; margin-bottom: 20px;"><div style="font-weight: 600; margin-bottom: 12px; color: #1d1d1f;">您的账号信息</div>${accountsHtml}</div>
      ${cdkeys.length > 0 ? `<button onclick="copyOpusAccounts(this.dataset.accounts)" data-accounts="${escapeHtml(cdkeys.join('\n'))}" style="width: 100%; padding: 12px; background: #007aff; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600; margin-bottom: 12px;">复制所有账号</button>` : ''}
      <button onclick="closeOpusPurchaseModal()" style="width: 100%; padding: 12px; background: #34c759; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600;">完成</button>
    </div>`;
  if (typeof lucide !== 'undefined') lucide.createIcons();
}


function copyOpusAccounts(accounts) {
  navigator.clipboard.writeText(accounts).then(() => showCustomAlert('账号信息已复制', 'success')).catch(() => showCustomAlert('复制失败', 'error'));
}


// ==================== 全局包装器 ====================
// 将 AccountManager 的方法暴露为全局函数，以便 HTML 中的 onclick 属性以及 renderer.js 中原有代码可以直接调用

window.loadAccounts = function() {
  if (window.AccountManager) return window.AccountManager.loadAccounts();
};

window.showAddAccountForm = function() {
  if (window.AccountManager) return window.AccountManager.showAddAccountForm();
};

window.hideAddAccountForm = function() {
  if (window.AccountManager) return window.AccountManager.hideAddAccountForm();
};

window.addManualAccount = function() {
  if (window.AccountManager) return window.AccountManager.addManualAccount();
};

window.deleteAccount = function(event) {
  if (window.AccountManager) return window.AccountManager.deleteAccount(event);
};

window.deleteAllAccounts = function() {
  if (window.AccountManager) return window.AccountManager.deleteAllAccounts();
};

window.exportAccounts = function() {
  if (window.AccountManager) return window.AccountManager.exportAccounts();
};

window.exportSingleAccount = function(email, password) {
  if (window.AccountManager) return window.AccountManager.exportSingleAccount(email, password);
};

window.switchAccount = function(event) {
  if (window.AccountManager) return window.AccountManager.switchAccount(event);
};

window.viewAccountDetails = function(event) {
  if (window.AccountManager) return window.AccountManager.viewAccountDetails(event);
};

window.refreshAccountInfo = function(event) {
  if (window.AccountManager) return window.AccountManager.refreshAccountInfo(event);
};

window.togglePassword = function(event) {
  if (window.AccountManager) return window.AccountManager.togglePassword(event);
};

window.copyEmailText = function(event) {
  if (window.AccountManager) return window.AccountManager.copyEmailText(event);
};

window.copyPasswordText = function(event) {
  if (window.AccountManager) return window.AccountManager.copyPasswordText(event);
};

