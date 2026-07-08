/**
 * 自动绑卡模块
 * 支持获取绑卡链接、打开系统浏览器、自定义账单信息和虚拟卡
 */

const AutoBindCard = {
  // 当前选中的账号
  selectedAccount: null,

  // 绑卡状态监控（记录正在绑卡的账号信息）
  bindingStatus: {
    accountId: null,
    email: null,
    originalType: null,  // 绑卡前的账号类型
    isBinding: false      // 是否正在进行绑卡
  },

  // 批量绑卡处理的账号列表（用于关闭弹窗时检测状态）
  batchProcessedAccounts: [],

  // 常量配置（避免魔法数字和魔法字符串）
  constants: {
    DEBOUNCE_DELAY: 500,         // 防抖延迟（毫秒）
    BATCH_WAIT_TIME: 15000,      // 批次等待时间（毫秒）
    DEFAULT_CONCURRENCY: 3,       // 默认并发线程数
    MAX_CONCURRENCY: 5,           // 最大并发线程数
    TOAST_DURATION: 10000,        // Toast显示时长（毫秒）
    MODAL_CHECK_INTERVAL: 500,    // 弹窗检查间隔（毫秒）
    // 账号类型常量
    ACCOUNT_TYPES: {
      FREE: 'free',
      PRO: 'pro',
      TRIAL: 'trial',
      TEAM: 'team',
      ENTERPRISE: 'enterprise'
    }
  },

  // 绑卡配置
  config: {
    // 填写模式: 'manual' = 手动填写, 'auto' = 自动填写
    fillMode: 'manual',

    // 账号选择
    selectedAccountId: null,  // 保存选中的账号ID

    // 账单信息模式: 'random' = 随机生成, 'custom' = 用户自定义
    billingMode: 'random',

    // 账单信息（仅在 custom 模式下保存）
    billingName: '',
    billingCountry: 'CN',
    billingState: '',  // 省/州
    billingCity: '',
    billingDistrict: '',  // 地区
    billingAddress: '',
    billingAddress2: '',  // 地址第2行
    billingPostalCode: '',

    // 虚拟卡配置
    cardMode: 'bin', // 'bin' = 使用卡号段生成, 'full' = 完整卡信息, 'batch' = 批量导入, 'advanced' = 高级模式
    cardBin: '55988803',
    cardNumber: '',
    cardExpMonth: '',
    cardExpYear: '',
    cardCvv: '',
    batchCardText: '' // 批量导入的卡片原始文本
  },

  // 每日使用限制
  dailyLimit: 50,

  // 缓存使用次数数据
  usageData: { date: '', count: 0 },

  /**
   * HTML转义函数，防止XSS注入攻击
   * @param {string} str - 需要转义的字符串
   * @returns {string} 转义后的安全字符串
   */
  escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>"']/g, char => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[char]);
  },

  /**
   * 获取今天的日期字符串 (YYYY-MM-DD)
   */
  getTodayStr() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  },

  /**
   * 从配置文件加载使用次数
   */
  async loadUsageFromConfig() {
    try {
      const result = await window.ipcRenderer.invoke('load-windsurf-config');
      console.log('加载配置文件:', result);
      const today = this.getTodayStr();
      // 正确解析IPC返回结构：result.config 才是实际配置
      const config = (result && result.success && result.config) ? result.config : null;
      if (config && config.autoBindUsage && config.autoBindUsage.date === today) {
        this.usageData = config.autoBindUsage;
        console.log('加载使用次数成功:', this.usageData);
      } else {
        // 日期不同或无数据，重置计数
        this.usageData = { date: today, count: 0 };
        console.log('使用次数重置（日期不同或无数据）:', this.usageData);
      }
    } catch (e) {
      console.error('加载使用次数失败:', e);
      this.usageData = { date: this.getTodayStr(), count: 0 };
    }
  },

  /**
   * 保存使用次数到配置文件
   */
  async saveUsageToConfig() {
    try {
      const result = await window.ipcRenderer.invoke('load-windsurf-config');
      // 正确解析IPC返回结构：result.config 才是实际配置
      let config = (result && result.success && result.config) ? result.config : {};
      // 确保 config 是对象
      if (!config || typeof config !== 'object') {
        config = {};
      }
      config.autoBindUsage = this.usageData;
      const saveResult = await window.ipcRenderer.invoke('save-windsurf-config', config);
      console.log('保存使用次数:', this.usageData, '结果:', saveResult);
    } catch (e) {
      console.error('保存使用次数失败:', e);
    }
  },

  /**
   * 获取今日使用次数
   */
  getTodayUsage() {
    const today = this.getTodayStr();
    if (this.usageData.date === today) {
      return this.usageData.count || 0;
    }
    return 0;
  },

  /**
   * 增加今日使用次数
   */
  async incrementUsage() {
    const today = this.getTodayStr();
    if (this.usageData.date !== today) {
      this.usageData = { date: today, count: 0 };
    }
    this.usageData.count++;
    await this.saveUsageToConfig();
  },

  /**
   * 检查是否超过每日限制
   */
  isLimitExceeded() {
    return this.getTodayUsage() >= this.dailyLimit;
  },

  /**
   * 获取距离明天0点的剩余时间（毫秒）
   */
  getTimeUntilReset() {
    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    return tomorrow.getTime() - now.getTime();
  },

  /**
   * 格式化剩余时间
   */
  formatTimeRemaining(ms) {
    const hours = Math.floor(ms / (1000 * 60 * 60));
    const minutes = Math.floor((ms % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((ms % (1000 * 60)) / 1000);
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  },

  /**
   * 显示限制弹窗（不可关闭）
   */
  showLimitModal() {
    // 移除已存在的弹窗
    const existing = document.getElementById('bindCardLimitModal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'bindCardLimitModal';
    modal.style.cssText = `
      position: fixed; top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(15, 23, 42, 0.9); z-index: 99999;
      display: flex; align-items: center; justify-content: center;
      backdrop-filter: blur(8px);
    `;

    modal.innerHTML = `
      <div style="background: white; border-radius: 16px; padding: 32px; max-width: 400px; text-align: center; box-shadow: 0 25px 50px rgba(0,0,0,0.25);">
        <div style="width: 64px; height: 64px; background: linear-gradient(135deg, #ef4444, #dc2626); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 20px;">
          <i data-lucide="alert-circle" style="width: 32px; height: 32px; color: white;"></i>
        </div>
        <h3 style="font-size: 20px; font-weight: 700; color: #1e293b; margin: 0 0 12px;">今日使用次数已达上限</h3>
        <p style="font-size: 14px; color: #64748b; margin: 0 0 20px; line-height: 1.5;">
          每天限制使用 <strong style="color: #ef4444;">${this.dailyLimit}</strong> 次绑卡功能<br>
          请等待重置后再试
        </p>
        <div style="background: #f8fafc; border-radius: 12px; padding: 16px; margin-bottom: 20px;">
          <div style="font-size: 12px; color: #94a3b8; margin-bottom: 8px;">距离重置还有</div>
          <div id="limitCountdown" style="font-size: 36px; font-weight: 700; color: #2563eb; font-family: 'SF Mono', Monaco, monospace;">
            ${this.formatTimeRemaining(this.getTimeUntilReset())}
          </div>
        </div>
        <div style="font-size: 12px; color: #94a3b8;">
          今日已使用: <strong style="color: #1e293b;">${this.getTodayUsage()}</strong> / ${this.dailyLimit} 次
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    // 初始化图标
    if (typeof lucide !== 'undefined') lucide.createIcons();

    // 启动倒计时
    this.startCountdown();
  },

  /**
   * 启动倒计时
   */
  startCountdown() {
    // 清除旧的定时器
    if (this.countdownTimer) clearInterval(this.countdownTimer);

    this.countdownTimer = setInterval(() => {
      const remaining = this.getTimeUntilReset();
      const countdownEl = document.getElementById('limitCountdown');

      if (remaining <= 0) {
        // 时间到，移除弹窗
        clearInterval(this.countdownTimer);
        const modal = document.getElementById('bindCardLimitModal');
        if (modal) modal.remove();
        // 刷新页面
        if (typeof showCenterMessage === 'function') {
          showCenterMessage('限制已重置，可以继续使用', 'success');
        }
      } else if (countdownEl) {
        countdownEl.textContent = this.formatTimeRemaining(remaining);
      }
    }, 1000);
  },

  /**
   * 隐藏限制弹窗
   */
  hideLimitModal() {
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    const modal = document.getElementById('bindCardLimitModal');
    if (modal) modal.remove();
  },

  // 各国家地址数据
  countryData: {
    // 中国
    CN: {
      name: '中国',
      hasProvince: true,
      hasDistrict: true,
      hasPostalCode: true,
      provinceLabel: '省/州',
      cityLabel: '城市',
      districtLabel: '地区',
      provinces: ['广东省', '北京市', '上海市', '浙江省', '江苏省', '四川省', '湖北省', '湖南省', '山东省', '福建省', '安徽省', '河南省', '河北省', '辽宁省', '陕西省', '天津市', '重庆市']
    },
    // 香港
    HK: {
      name: '香港',
      hasProvince: true,
      hasDistrict: false,
      hasPostalCode: false,
      provinceLabel: '地区',
      cityLabel: '地区',
      districtLabel: '',
      provinces: ['Kowloon', 'Hong Kong', 'New Territories'],
      provinceNames: { 'Kowloon': '九龍', 'Hong Kong': '香港島', 'New Territories': '新界' }
    },
    // 美国
    US: {
      name: '美国',
      hasProvince: true,
      hasDistrict: false,
      hasPostalCode: true,
      provinceLabel: '州/省',
      cityLabel: '城市',
      districtLabel: '',
      provinces: ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'],
      provinceNames: {
        'AL': 'Alabama', 'AK': 'Alaska', 'AZ': 'Arizona', 'AR': 'Arkansas', 'CA': 'California',
        'CO': 'Colorado', 'CT': 'Connecticut', 'DE': 'Delaware', 'DC': 'District of Columbia', 'FL': 'Florida',
        'GA': 'Georgia', 'HI': 'Hawaii', 'ID': 'Idaho', 'IL': 'Illinois', 'IN': 'Indiana',
        'IA': 'Iowa', 'KS': 'Kansas', 'KY': 'Kentucky', 'LA': 'Louisiana', 'ME': 'Maine',
        'MD': 'Maryland', 'MA': 'Massachusetts', 'MI': 'Michigan', 'MN': 'Minnesota', 'MS': 'Mississippi',
        'MO': 'Missouri', 'MT': 'Montana', 'NE': 'Nebraska', 'NV': 'Nevada', 'NH': 'New Hampshire',
        'NJ': 'New Jersey', 'NM': 'New Mexico', 'NY': 'New York', 'NC': 'North Carolina', 'ND': 'North Dakota',
        'OH': 'Ohio', 'OK': 'Oklahoma', 'OR': 'Oregon', 'PA': 'Pennsylvania', 'RI': 'Rhode Island',
        'SC': 'South Carolina', 'SD': 'South Dakota', 'TN': 'Tennessee', 'TX': 'Texas', 'UT': 'Utah',
        'VT': 'Vermont', 'VA': 'Virginia', 'WA': 'Washington', 'WV': 'West Virginia', 'WI': 'Wisconsin', 'WY': 'Wyoming'
      },
      cities: ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Phoenix', 'Philadelphia', 'San Antonio', 'San Diego', 'Dallas', 'San Jose'],
      postalCodes: ['10001', '90001', '60601', '77001', '85001', '19101', '78201', '92101', '75201', '95101']
    }
  },

  // 中国省份和城市数据
  chinaProvinces: [
    { name: '广东省', cities: ['广州', '深圳', '东莞', '佛山', '珠海'], districts: ['天河区', '福田区', '南城区', '禅城区', '香洲区'], postalCodes: ['510000', '518000', '523000', '528000', '519000'] },
    { name: '北京市', cities: ['北京'], districts: ['朝阳区', '海淀区', '西城区', '东城区'], postalCodes: ['100000'] },
    { name: '上海市', cities: ['上海'], districts: ['浦东新区', '黄浦区', '徐汇区', '静安区'], postalCodes: ['200000'] },
    { name: '浙江省', cities: ['杭州', '宁波', '温州', '嘉兴'], districts: ['西湖区', '江北区', '鹿城区', '南湖区'], postalCodes: ['310000', '315000', '325000', '314000'] },
    { name: '江苏省', cities: ['南京', '苏州', '无锡', '常州'], districts: ['玄武区', '姑苏区', '锡山区', '天宁区'], postalCodes: ['210000', '215000', '214000', '213000'] },
    { name: '四川省', cities: ['成都', '绵阳', '德阳'], districts: ['武侯区', '涪城区', '旌阳区'], postalCodes: ['610000', '621000', '618000'] },
    { name: '湖北省', cities: ['武汉', '宜昌', '襄阳'], districts: ['武昌区', '西陵区', '襄城区'], postalCodes: ['430000', '443000', '441000'] },
    { name: '湖南省', cities: ['长沙', '株洲', '湘潭'], districts: ['芙蓉区', '天元区', '雨湖区'], postalCodes: ['410000', '412000', '411000'] },
    { name: '山东省', cities: ['济南', '青岛', '烟台'], districts: ['历下区', '市南区', '芝罘区'], postalCodes: ['250000', '266000', '264000'] },
    { name: '福建省', cities: ['福州', '厦门', '泉州'], districts: ['鼓楼区', '思明区', '丰泽区'], postalCodes: ['350000', '361000', '362000'] },
    { name: '安徽省', cities: ['合肥', '芜湖', '蚌埠'], districts: ['包河区', '镜湖区', '蚌山区'], postalCodes: ['230000', '241000', '233000'] },
    { name: '河南省', cities: ['郑州', '洛阳', '开封'], districts: ['金水区', '洛龙区', '龙亭区'], postalCodes: ['450000', '471000', '475000'] },
    { name: '河北省', cities: ['石家庄', '唐山', '秦皇岛'], districts: ['长安区', '路北区', '海港区'], postalCodes: ['050000', '063000', '066000'] },
    { name: '辽宁省', cities: ['沈阳', '大连', '鞍山'], districts: ['和平区', '中山区', '铁东区'], postalCodes: ['110000', '116000', '114000'] },
    { name: '陕西省', cities: ['西安', '咸阳', '宝鸡'], districts: ['雁塔区', '秦都区', '金台区'], postalCodes: ['710000', '712000', '721000'] },
    { name: '天津市', cities: ['天津'], districts: ['和平区', '南开区', '河西区'], postalCodes: ['300000'] },
    { name: '重庆市', cities: ['重庆'], districts: ['渝中区', '江北区', '沙坪坝区'], postalCodes: ['400000'] }
  ],

  // 各国姓名数据
  nameData: {
    // 中国名字
    CN: {
      surnames: ['王', '李', '张', '刘', '陈', '杨', '黄', '赵', '周', '吴', '徐', '孙', '马', '朱', '胡', '郭', '何', '林', '罗', '高'],
      givenNames: ['伟', '芳', '娜', '敏', '静', '丽', '强', '磊', '军', '洋', '勇', '艳', '杰', '涛', '明', '超', '秀英', '桂英', '建华', '志强', '文杰', '晓明', '雪梅', '春华'],
      format: 'surname_first' // 姓在前
    },
    // 香港名字（中英混合）
    HK: {
      surnames: ['Chan', 'Wong', 'Lee', 'Lam', 'Cheung', 'Ho', 'Ng', 'Leung', 'Yip', 'Fung', 'Tsang', 'Chow', 'Tang', 'Yeung', 'Kwok'],
      givenNames: ['Wing', 'Wai', 'Chi', 'Kin', 'Man', 'Hoi', 'Yee', 'Mei', 'Siu', 'Pak', 'Kai', 'Ming', 'Fai', 'Ying', 'Tak'],
      format: 'given_first' // 名在前
    },
    // 美国名字
    US: {
      surnames: ['Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis', 'Rodriguez', 'Martinez', 'Wilson', 'Anderson', 'Taylor', 'Thomas', 'Moore'],
      givenNames: ['James', 'John', 'Robert', 'Michael', 'David', 'William', 'Richard', 'Joseph', 'Mary', 'Patricia', 'Jennifer', 'Linda', 'Elizabeth', 'Barbara', 'Susan', 'Emma', 'Olivia', 'Ava'],
      format: 'given_first' // 名在前
    }
  },

  // 兼容旧代码
  chineseNames: {
    surnames: ['王', '李', '张', '刘', '陈', '杨', '黄', '赵', '周', '吴', '徐', '孙', '马', '朱', '胡', '郭', '何', '林', '罗', '高'],
    givenNames: ['伟', '芳', '娜', '敏', '静', '丽', '强', '磊', '军', '洋', '勇', '艳', '杰', '涛', '明', '超', '秀英', '桂英', '建华', '志强', '文杰', '晓明', '雪梅', '春华']
  },

  // 街道名称
  streetNames: ['建国路', '人民路', '中山路', '解放路', '和平路', '胜利路', '文化路', '新华路', '光明路', '幸福路', '长安街', '南京路', '淮海路'],

  /**
   * 初始化模块
   */
  async init() {
    await this.loadConfig();
    // 加载页面账号列表（自定义下拉菜单）
    await this.loadPageAccountList();
    // 初始化卡号段验证状态
    setTimeout(() => {
      const binInput = document.getElementById('autoBindCardBin');
      if (binInput) {
        // 如果有已保存的卡头则使用，否则留空让用户输入
        binInput.value = this.config.cardBin || '';
        this.validateCardBin(binInput);
      }
    }, 100);
  },

  /**
   * 加载配置（从 windsurf-app-config.json）
   */
  async loadConfig() {
    try {
      // 先从 localStorage 加载（兼容旧数据）
      const saved = localStorage.getItem('autoBindCardConfig');
      if (saved) {
        const parsed = JSON.parse(saved);
        this.config = { ...this.config, ...parsed };
      }

      // 再从 JSON 文件加载（优先级更高）
      if (window.ipcRenderer) {
        const result = await window.ipcRenderer.invoke('load-windsurf-config');
        if (result.success && result.config && result.config.autoBindCard) {
          const fileConfig = result.config.autoBindCard;
          // 加载账号选择
          if (fileConfig.selectedAccountId !== undefined) this.config.selectedAccountId = fileConfig.selectedAccountId;
          // 加载填写模式
          if (fileConfig.fillMode) this.config.fillMode = fileConfig.fillMode;
          // 加载虚拟卡配置
          if (fileConfig.cardMode) this.config.cardMode = fileConfig.cardMode;
          if (fileConfig.cardBin) this.config.cardBin = fileConfig.cardBin;
          if (fileConfig.cardNumber) this.config.cardNumber = fileConfig.cardNumber;
          if (fileConfig.cardExpMonth) this.config.cardExpMonth = fileConfig.cardExpMonth;
          if (fileConfig.cardExpYear) this.config.cardExpYear = fileConfig.cardExpYear;
          if (fileConfig.cardCvv) this.config.cardCvv = fileConfig.cardCvv;
          if (fileConfig.batchCardText) this.config.batchCardText = fileConfig.batchCardText;
          // 加载账单模式
          if (fileConfig.billingMode) this.config.billingMode = fileConfig.billingMode;
          // 加载国家选择（两种模式都加载）
          if (fileConfig.billingCountry) {
            this.config.billingCountry = fileConfig.billingCountry;
          }
          // 加载其他账单信息（仅在 custom 模式下加载）
          if (fileConfig.billingMode === 'custom') {
            if (fileConfig.billingName) this.config.billingName = fileConfig.billingName;
            if (fileConfig.billingState !== undefined) this.config.billingState = fileConfig.billingState;
            if (fileConfig.billingCity) this.config.billingCity = fileConfig.billingCity;
            if (fileConfig.billingDistrict !== undefined) this.config.billingDistrict = fileConfig.billingDistrict;
            if (fileConfig.billingAddress) this.config.billingAddress = fileConfig.billingAddress;
            if (fileConfig.billingAddress2 !== undefined) this.config.billingAddress2 = fileConfig.billingAddress2;
            if (fileConfig.billingPostalCode) this.config.billingPostalCode = fileConfig.billingPostalCode;
          }
          console.log('已从配置文件加载绑卡设置, 账号ID:', this.config.selectedAccountId, ', 填写模式:', this.config.fillMode, ', 卡号段:', this.config.cardBin, ', 卡片模式:', this.config.cardMode);
        }
      }
    } catch (e) {
      console.error('加载绑卡配置失败:', e);
    }
  },

  /**
   * 保存配置（到 windsurf-app-config.json）
   */
  async saveConfig() {
    try {
      // 保存到 localStorage（兼容）
      localStorage.setItem('autoBindCardConfig', JSON.stringify(this.config));

      // 保存到 JSON 文件
      if (window.ipcRenderer) {
        // 先读取现有配置
        const result = await window.ipcRenderer.invoke('load-windsurf-config');
        const existingConfig = result.success ? result.config : {};

        // 合并绑卡配置（包括虚拟卡配置、账号选择和账单信息）
        existingConfig.autoBindCard = {
          // 账号选择
          selectedAccountId: this.config.selectedAccountId,
          // 填写模式
          fillMode: this.config.fillMode || 'manual',
          // 虚拟卡配置
          cardMode: this.config.cardMode,
          cardBin: this.config.cardBin,
          cardNumber: this.config.cardNumber,
          cardExpMonth: this.config.cardExpMonth,
          cardExpYear: this.config.cardExpYear,
          cardCvv: this.config.cardCvv,
          batchCardText: this.config.batchCardText || '', // 批量导入的卡片原始文本
          // 账单模式
          billingMode: this.config.billingMode || 'random',
          // 账单信息
          // 国家选择：两种模式都保存（随机模式下用户可以选择国家）
          billingCountry: this.config.billingCountry || 'CN',
          // 其他账单信息：仅在 custom 模式下保存
          billingName: this.config.billingMode === 'custom' ? (this.config.billingName || '') : '',
          billingState: this.config.billingMode === 'custom' ? (this.config.billingState || '') : '',
          billingCity: this.config.billingMode === 'custom' ? (this.config.billingCity || '') : '',
          billingDistrict: this.config.billingMode === 'custom' ? (this.config.billingDistrict || '') : '',
          billingAddress: this.config.billingMode === 'custom' ? (this.config.billingAddress || '') : '',
          billingAddress2: this.config.billingMode === 'custom' ? (this.config.billingAddress2 || '') : '',
          billingPostalCode: this.config.billingMode === 'custom' ? (this.config.billingPostalCode || '') : ''
        };

        // 保存
        await window.ipcRenderer.invoke('save-windsurf-config', existingConfig);
        console.log('绑卡设置已保存到配置文件, 卡号段:', this.config.cardBin, ', 卡片模式:', this.config.cardMode);
      }
    } catch (e) {
      console.error('保存绑卡配置失败:', e);
    }
  },

  /**
   * 验证卡号段格式并更新提示
   * 标准卡号为16位（部分卡可能是15或19位）
   */
  validateCardBin(input) {
    const value = input.value.replace(/\s/g, ''); // 去除空格
    const length = value.length;
    const lengthEl = document.getElementById('autoBindCardBinLength');
    const statusEl = document.getElementById('autoBindCardBinStatus');

    if (!lengthEl) return;

    // 检查是否只包含数字和x
    const validChars = /^[0-9xX]+$/.test(value);

    // 更新长度显示
    lengthEl.textContent = `${length}位`;

    // 验证纯数字
    const validDigits = /^[0-9]+$/.test(value);

    if (length >= 6 && length <= 8 && validDigits) {
      // 正确：6-8位纯数字卡头
      lengthEl.style.color = '#4CAF50';
      lengthEl.textContent = `${length}位 ✓`;
      input.style.borderColor = '';
    } else if (length >= 6 && validDigits) {
      // 也可接受：超过8位的纯数字（会自动截取前6-8位）
      lengthEl.style.color = '#4CAF50';
      lengthEl.textContent = `${length}位 (取前6-8位)`;
      input.style.borderColor = '';
    } else if (length < 6) {
      // 错误：位数不足
      lengthEl.style.color = '#f44336';
      lengthEl.textContent = `${length}/6 (不足)`;
      input.style.borderColor = '#f44336';
    } else if (!validDigits) {
      // 警告：包含非数字字符，需输入纯数字卡头
      lengthEl.style.color = '#FF9800';
      lengthEl.textContent = `${length}位 (请输入纯数字)`;
      input.style.borderColor = '#FF9800';
    }

    // 同步更新配置
    this.config.cardBin = value;
  },

  /**
   * Luhn算法计算校验位
   */
  luhnChecksum(cardNumber) {
    const digits = cardNumber.split('').map(Number);
    let sum = 0;
    let isEven = false;

    for (let i = digits.length - 1; i >= 0; i--) {
      let digit = digits[i];
      if (isEven) {
        digit *= 2;
        if (digit > 9) digit -= 9;
      }
      sum += digit;
      isEven = !isEven;
    }

    return sum % 10;
  },

  /**
   * 根据卡号段生成完整卡号
   * @param {string} binPattern - 卡号段模板，支持数字和x（表示随机数字）
   * @returns {string} 生成的完整卡号（通过Luhn校验）
   */
  generateCardNumber(binPattern) {
    // 预处理：只保留数字和x字符，过滤非法输入
    const validPattern = String(binPattern || '').replace(/[^0-9xX]/g, '');

    // 边界检查：卡号段长度不足时使用默认值
    if (validPattern.length < 6) {
      console.warn('[绑卡] 卡号段长度不足，使用默认值');
      return this.generateCardNumber('559888xxxxxxxxxx');
    }

    // 确保卡号长度为16位（标准信用卡长度）
    let pattern = validPattern;
    if (pattern.length < 16) {
      // 不足16位时用x补齐
      pattern = pattern + 'x'.repeat(16 - pattern.length);
    } else if (pattern.length > 16) {
      // 超过16位时截取
      pattern = pattern.slice(0, 16);
    }

    let cardNumber = '';
    for (const char of pattern) {
      if (char.toLowerCase() === 'x') {
        cardNumber += Math.floor(Math.random() * 10);
      } else {
        cardNumber += char;
      }
    }

    // 去掉最后一位，计算校验位
    cardNumber = cardNumber.slice(0, -1);
    const checksum = this.luhnChecksum(cardNumber + '0');
    const checkDigit = (10 - checksum) % 10;

    return cardNumber + checkDigit;
  },

  /**
   * 生成随机卡片信息
   * 优先使用 CardGenerator 增强算法
   */
  generateCardInfo() {
    // 从卡号段模板中提取 BIN（前6-8位纯数字）
    const rawBin = this.config.cardBin || '';
    // 提取所有数字，取前6-8位作为BIN
    const digitsOnly = rawBin.replace(/\D/g, '');
    // 优先取8位，不足则取6位，再不足则取全部
    let bin = digitsOnly.length >= 8 ? digitsOnly.slice(0, 8) :
      digitsOnly.length >= 6 ? digitsOnly.slice(0, 6) : digitsOnly;

    console.log('[绑卡] 提取BIN码:', rawBin, '->', bin);

    if (typeof window.CardGenerator !== 'undefined') {
      // 使用标准模式 (1-5年随机)
      const generated = window.CardGenerator.generateFullCard(bin, window.CardGenerator.GenerationMode.STANDARD);
      return {
        cardNumber: generated.cardNumber,
        month: generated.expiryDate.split('/')[0],
        year: '20' + generated.expiryDate.split('/')[1],
        cvv: generated.cvv
      };
    }

    // 回退逻辑 (如果 CardGenerator 未加载)
    const cardNumber = this.generateCardNumber(bin);
    const month = String(Math.floor(Math.random() * 12) + 1).padStart(2, '0');
    const currentYear = new Date().getFullYear();
    const year = String(currentYear + Math.floor(Math.random() * 5) + 1).slice(-2);
    const cvv = String(Math.floor(Math.random() * 1000)).padStart(3, '0');

    return { cardNumber, month, year, cvv };
  },

  /**
   * 生成随机姓名（根据国家）
   */
  generateRandomName(countryCode) {
    const country = countryCode || this.config.billingCountry || 'CN';
    const nameInfo = this.nameData[country] || this.nameData['CN'];

    const surname = nameInfo.surnames[Math.floor(Math.random() * nameInfo.surnames.length)];
    const givenName = nameInfo.givenNames[Math.floor(Math.random() * nameInfo.givenNames.length)];

    // 根据国家格式组合名字
    if (nameInfo.format === 'given_first') {
      return givenName + ' ' + surname; // 英文格式：名 姓
    } else {
      return surname + givenName; // 中文格式：姓名
    }
  },

  /**
   * 生成随机地址（根据国家）
   */
  generateRandomAddress(countryCode) {
    const country = countryCode || this.config.billingCountry || 'CN';

    // 中国地址
    if (country === 'CN') {
      const province = this.chinaProvinces[Math.floor(Math.random() * this.chinaProvinces.length)];
      const cityIndex = Math.floor(Math.random() * province.cities.length);
      const city = province.cities[cityIndex];
      const district = province.districts[Math.floor(Math.random() * province.districts.length)];
      const postalCode = province.postalCodes[cityIndex] || province.postalCodes[0];
      const street = this.streetNames[Math.floor(Math.random() * this.streetNames.length)];
      const streetNumber = Math.floor(Math.random() * 999) + 1;
      const building = Math.floor(Math.random() * 50) + 1;
      const floor = Math.floor(Math.random() * 30) + 1;
      const room = Math.floor(Math.random() * 10) + 1;

      return {
        country: 'CN',
        province: province.name,
        city: city,
        district: district,
        address: `${street}${streetNumber}号`,
        address2: `${building}栋${floor}层${room}室`,
        postalCode: postalCode
      };
    }

    // 香港地址
    if (country === 'HK') {
      const regions = ['Kowloon', 'Hong Kong', 'New Territories'];
      const areas = ['旺角', '尖沙咀', '中环', '铜锣湾', '沙田', '荃湾', '观塘', '九龙塘'];
      const streets = ['弥敦道', '广东道', '德辅道', '轩尼诗道', '皇后大道'];
      const region = regions[Math.floor(Math.random() * regions.length)];
      const area = areas[Math.floor(Math.random() * areas.length)];
      const street = streets[Math.floor(Math.random() * streets.length)];
      const streetNumber = Math.floor(Math.random() * 500) + 1;
      const floor = Math.floor(Math.random() * 30) + 1;
      const unit = String.fromCharCode(65 + Math.floor(Math.random() * 6));

      return {
        country: 'HK',
        province: region,
        city: area,
        district: '',
        address: `${street}${streetNumber}号`,
        address2: `${floor}楼${unit}室`,
        postalCode: ''
      };
    }

    // 美国地址
    if (country === 'US') {
      const usData = this.countryData.US;
      const stateIndex = Math.floor(Math.random() * usData.provinces.length);
      const state = usData.provinces[stateIndex];
      const cities = ['New York', 'Los Angeles', 'Chicago', 'Houston', 'Phoenix', 'San Diego', 'Dallas', 'San Jose', 'Austin', 'Seattle'];
      const streetTypes = ['St', 'Ave', 'Blvd', 'Dr', 'Ln', 'Rd', 'Way', 'Ct'];
      const streetNames = ['Main', 'Oak', 'Maple', 'Cedar', 'Pine', 'Elm', 'Washington', 'Park', 'Lake', 'Hill'];
      const city = cities[Math.floor(Math.random() * cities.length)];
      const streetName = streetNames[Math.floor(Math.random() * streetNames.length)];
      const streetType = streetTypes[Math.floor(Math.random() * streetTypes.length)];
      const streetNumber = Math.floor(Math.random() * 9999) + 1;
      const zipCode = String(Math.floor(Math.random() * 90000) + 10000);

      // 随机生成地址第2行：Apt/Suite/Unit/Floor
      const aptTypes = ['Apt', 'Suite', 'Unit', 'Floor', '#'];
      const aptType = aptTypes[Math.floor(Math.random() * aptTypes.length)];
      const aptNumber = Math.floor(Math.random() * 999) + 1;
      const address2 = `${aptType} ${aptNumber}`;

      return {
        country: 'US',
        province: state,
        city: city,
        district: '',
        address: `${streetNumber} ${streetName} ${streetType}`,
        address2: address2,
        postalCode: zipCode
      };
    }

    // 默认返回中国地址
    return this.generateRandomAddress('CN');
  },

  /**
   * 打开自动绑卡弹窗
   */
  async openModal() {
    // 移除已存在的弹窗
    const existingModal = document.getElementById('autoBindCardModal');
    if (existingModal) existingModal.remove();

    // 获取账号列表
    const result = await window.ipcRenderer.invoke('get-accounts');
    const accounts = result.success ? result.accounts : [];

    // 生成账号选项（使用escapeHtml防止XSS）
    const accountOptions = accounts.map(acc =>
      `<option value="${this.escapeHtml(acc.id)}" data-email="${this.escapeHtml(acc.email)}" data-password="${this.escapeHtml(acc.password)}">${this.escapeHtml(acc.email)}</option>`
    ).join('');

    const modalHTML = `
      <div id="autoBindCardModal" class="modal-overlay" style="display: flex;">
        <div class="modal-dialog" style="max-width: 600px; width: 95%; max-height: 90vh; overflow-y: auto; background: white; border-radius: 12px;" onclick="event.stopPropagation()">
          <div class="modern-modal-header">
            <div class="modal-title-row">
              <i data-lucide="credit-card" style="width: 24px; height: 24px; color: #34c759;"></i>
              <h3 class="modal-title">自动绑卡</h3>
            </div>
            <button class="modal-close-btn" onclick="AutoBindCard.closeModal()" title="关闭">
              <i data-lucide="x" style="width: 20px; height: 20px;"></i>
            </button>
          </div>
          
          <div class="modern-modal-body" style="padding: 20px;">
            <!-- 账号选择 -->
            <div class="form-group">
              <label style="font-weight: 600; margin-bottom: 8px; display: block;">选择账号</label>
              <div class="custom-select-container" style="position: relative;">
                <div id="bindCardAccountTrigger" class="custom-select-trigger" onclick="AutoBindCard.toggleAccountDropdown()" 
                     style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; 
                            border: 1px solid var(--border-color, #e5e5ea); border-radius: 8px; cursor: pointer;
                            background: var(--glass-bg, rgba(255, 255, 255, 0.65)); backdrop-filter: blur(8px);">
                  <span id="bindCardAccountLabel" style="color: #86868b;">-- 请选择账号 --</span>
                  <i data-lucide="chevron-down" style="width: 16px; height: 16px; color: #86868b;"></i>
                </div>
                <div id="bindCardAccountDropdown" class="custom-select-dropdown" 
                     style="display: none; position: absolute; top: 100%; left: 0; right: 0; z-index: 1000;
                            background: rgba(255, 255, 255, 0.95); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
                            border: 1px solid var(--border-color, #e5e5ea); border-radius: 8px; margin-top: 4px;
                            max-height: 250px; overflow-y: auto; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);">
                  <div class="custom-select-option" data-value="" onclick="AutoBindCard.selectAccount('', '-- 请选择账号 --', '', '')"
                       style="padding: 10px 14px; cursor: pointer; border-bottom: 1px solid rgba(0,0,0,0.05); color: #86868b;">
                    -- 请选择账号 --
                  </div>
                  ${accounts.map(acc => `
                    <div class="custom-select-option" data-value="${this.escapeHtml(acc.id)}" data-email="${this.escapeHtml(acc.email)}" data-password="${this.escapeHtml(acc.password)}"
                         onclick="AutoBindCard.selectAccount('${this.escapeHtml(acc.id)}', '${this.escapeHtml(acc.email)}', '${this.escapeHtml(acc.email)}', '${this.escapeHtml(acc.password)}')"
                         style="padding: 10px 14px; cursor: pointer; border-bottom: 1px solid rgba(0,0,0,0.05);">
                      <div style="display: flex; align-items: center; gap: 8px;">
                        <i data-lucide="user" style="width: 14px; height: 14px; color: var(--primary, #8DA399);"></i>
                        <span style="color: var(--text-main, #1d1d1f); font-size: 13px;">${this.escapeHtml(acc.email)}</span>
                      </div>
                    </div>
                  `).join('')}
                </div>
                <!-- 隐藏的select用于存储选中值 -->
                <select id="bindCardAccount" style="display: none;">
                  <option value="">-- 请选择账号 --</option>
                  ${accountOptions}
                </select>
              </div>
            </div>
            
            <!-- 分隔线 -->
            <hr style="margin: 20px 0; border: none; border-top: 1px solid #eee;">
            
            <!-- 账单信息 -->
            <div style="margin-bottom: 16px;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
                <label style="font-weight: 600;">账单信息</label>
                <button class="btn btn-secondary" style="padding: 4px 12px; font-size: 12px;" onclick="AutoBindCard.randomizeBilling()">
                  <i data-lucide="shuffle" style="width: 14px; height: 14px;"></i> 随机生成
                </button>
              </div>
              
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                <div class="form-group" style="margin-bottom: 0;">
                  <label style="font-size: 12px; color: #666;">姓名</label>
                  <input type="text" id="bindCardName" class="form-control" placeholder="持卡人姓名" value="${this.config.billingName}">
                </div>
                <div class="form-group" style="margin-bottom: 0;">
                  <label style="font-size: 12px; color: #666;">国家</label>
                  <select id="bindCardCountry" class="form-control">
                    <option value="CN" ${this.config.billingCountry === 'CN' ? 'selected' : ''}>中国 (CN)</option>
                    <option value="HK" ${this.config.billingCountry === 'HK' ? 'selected' : ''}>香港 (HK)</option>
                    <option value="US" ${this.config.billingCountry === 'US' ? 'selected' : ''}>美国 (US)</option>
                  </select>
                </div>
                <div class="form-group" style="margin-bottom: 0;">
                  <label style="font-size: 12px; color: #666;">省/州</label>
                  <input type="text" id="bindCardState" class="form-control" placeholder="省份或州" value="${this.config.billingState || ''}">
                </div>
                <div class="form-group" style="margin-bottom: 0;">
                  <label style="font-size: 12px; color: #666;">城市</label>
                  <input type="text" id="bindCardCity" class="form-control" placeholder="城市" value="${this.config.billingCity}">
                </div>
                <div class="form-group" style="margin-bottom: 0;">
                  <label style="font-size: 12px; color: #666;">邮编</label>
                  <input type="text" id="bindCardPostalCode" class="form-control" placeholder="邮政编码" value="${this.config.billingPostalCode}">
                </div>
              </div>
              <div class="form-group" style="margin-top: 12px; margin-bottom: 0;">
                <label style="font-size: 12px; color: #666;">详细地址</label>
                <input type="text" id="bindCardAddress" class="form-control" placeholder="详细地址" value="${this.config.billingAddress}">
              </div>
            </div>
            
            <!-- 分隔线 -->
            <hr style="margin: 20px 0; border: none; border-top: 1px solid #eee;">
            
            <!-- 虚拟卡配置 -->
            <div style="margin-bottom: 16px;">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
                <label style="font-weight: 600;">虚拟卡信息</label>
                <div style="display: flex; gap: 8px;">
                  <label style="display: flex; align-items: center; gap: 4px; font-size: 12px; cursor: pointer;">
                    <input type="radio" name="cardMode" value="bin" ${this.config.cardMode === 'bin' ? 'checked' : ''} onchange="AutoBindCard.switchCardMode('bin')"> 卡号段生成
                  </label>
                  <label style="display: flex; align-items: center; gap: 4px; font-size: 12px; cursor: pointer;">
                    <input type="radio" name="cardMode" value="full" ${this.config.cardMode === 'full' ? 'checked' : ''} onchange="AutoBindCard.switchCardMode('full')"> 完整卡信息
                  </label>
                </div>
              </div>
              
              <!-- 卡号段模式 -->
              <div id="cardBinMode" style="display: ${this.config.cardMode === 'bin' ? 'block' : 'none'};">
                <div class="form-group" style="margin-bottom: 0;">
                  <label style="font-size: 12px; color: #666;">请输入你的卡头</label>
                  <input type="text" id="bindCardBin" class="form-control" placeholder="请输入6-8位卡头" value="${this.config.cardBin}">
                </div>
                <p style="font-size: 11px; color: #888; margin-top: 6px;">启动绑卡时将自动生成完整卡号、有效期和CVV</p>
              </div>
              
              <!-- 完整卡信息模式 -->
              <div id="cardFullMode" style="display: ${this.config.cardMode === 'full' ? 'block' : 'none'};">
                <div class="form-group" style="margin-bottom: 12px;">
                  <label style="font-size: 12px; color: #666;">卡号</label>
                  <input type="text" id="bindCardNumber" class="form-control" placeholder="16位卡号" value="${this.config.cardNumber}">
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px;">
                  <div class="form-group" style="margin-bottom: 0;">
                    <label style="font-size: 12px; color: #666;">有效月份</label>
                    <input type="text" id="bindCardExpMonth" class="form-control" placeholder="MM" maxlength="2" value="${this.config.cardExpMonth}">
                  </div>
                  <div class="form-group" style="margin-bottom: 0;">
                    <label style="font-size: 12px; color: #666;">有效年份</label>
                    <input type="text" id="bindCardExpYear" class="form-control" placeholder="YY" maxlength="2" value="${this.config.cardExpYear}">
                  </div>
                  <div class="form-group" style="margin-bottom: 0;">
                    <label style="font-size: 12px; color: #666;">CVV</label>
                    <input type="text" id="bindCardCvv" class="form-control" placeholder="CVV" maxlength="4" value="${this.config.cardCvv}">
                  </div>
                </div>
              </div>
            </div>
            
            <!-- 状态显示 -->
            <div id="bindCardStatus" style="display: none; padding: 12px; border-radius: 8px; margin-top: 16px; background: #f0f9ff; border: 1px solid #bae6fd;">
              <div style="display: flex; align-items: center; gap: 8px;">
                <i data-lucide="loader-2" id="bindCardSpinner" style="width: 16px; height: 16px; animation: spin 1s linear infinite;"></i>
                <span id="bindCardStatusText">准备中...</span>
              </div>
            </div>
          </div>
          
          <div class="modern-modal-footer" style="padding: 16px 20px; border-top: 1px solid #eee; display: flex; gap: 12px; justify-content: flex-end;">
            <button class="btn btn-secondary" onclick="AutoBindCard.closeModal()">
              取消
            </button>
            <button class="btn btn-primary" id="startBindCardBtn" onclick="AutoBindCard.startBindCard()">
              <i data-lucide="play" style="width: 16px; height: 16px;"></i>
              开始绑卡
            </button>
          </div>
        </div>
      </div>
      <style>
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
      </style>
    `;

    document.body.insertAdjacentHTML('beforeend', modalHTML);

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 每次打开弹窗都自动随机生成账单信息（不保存）
    this.randomizeBilling();

    // 恢复之前选中的账号（支持自定义下拉菜单）
    if (this.config.selectedAccountId) {
      const accountSelect = document.getElementById('bindCardAccount');
      if (accountSelect) {
        // 查找匹配的账号选项
        for (let i = 0; i < accountSelect.options.length; i++) {
          if (accountSelect.options[i].value === this.config.selectedAccountId) {
            accountSelect.selectedIndex = i;
            // 更新自定义下拉菜单的显示标签
            const labelEl = document.getElementById('bindCardAccountLabel');
            if (labelEl) {
              labelEl.textContent = accountSelect.options[i].text || accountSelect.options[i].getAttribute('data-email');
              labelEl.style.color = 'var(--text-main, #1d1d1f)';
            }
            break;
          }
        }
      }
    }

    // ESC 关闭
    this._escHandler = (e) => {
      if (e.key === 'Escape') this.closeModal();
    };
    document.addEventListener('keydown', this._escHandler);
  },

  /**
   * 关闭弹窗
   */
  async closeModal() {
    // 保存当前选中的账号和虚拟卡配置（账单信息不保存）
    const accountSelect = document.getElementById('bindCardAccount');
    if (accountSelect && accountSelect.value) {
      this.config.selectedAccountId = accountSelect.value;

      // 只保存虚拟卡配置，不保存账单信息
      if (this.config.cardMode === 'bin') {
        this.config.cardBin = document.getElementById('bindCardBin')?.value || '';
      } else {
        this.config.cardNumber = document.getElementById('bindCardNumber')?.value || '';
        this.config.cardExpMonth = document.getElementById('bindCardExpMonth')?.value || '';
        this.config.cardExpYear = document.getElementById('bindCardExpYear')?.value || '';
        this.config.cardCvv = document.getElementById('bindCardCvv')?.value || '';
      }

      this.saveConfig();
    }

    const modal = document.getElementById('autoBindCardModal');
    if (modal) modal.remove();
    if (this._escHandler) {
      document.removeEventListener('keydown', this._escHandler);
    }

    // 如果正在进行绑卡，检测一次绑卡状态
    if (this.bindingStatus.isBinding && this.bindingStatus.accountId) {
      await this.checkBindCardStatus();
    }
  },

  /**
   * 切换账号下拉菜单显示状态
   */
  toggleAccountDropdown() {
    const dropdown = document.getElementById('bindCardAccountDropdown');
    if (dropdown) {
      const isVisible = dropdown.style.display !== 'none';
      dropdown.style.display = isVisible ? 'none' : 'block';
    }
  },

  /**
   * 选择账号（自定义下拉菜单）
   */
  selectAccount(id, label, email, password) {
    // 更新显示标签
    const labelEl = document.getElementById('bindCardAccountLabel');
    if (labelEl) {
      labelEl.textContent = label;
      labelEl.style.color = id ? 'var(--text-main, #1d1d1f)' : '#86868b';
    }

    // 更新隐藏的select值
    const select = document.getElementById('bindCardAccount');
    if (select) {
      select.value = id;
      // 同时更新对应option的data属性
      const options = select.options;
      for (let i = 0; i < options.length; i++) {
        if (options[i].value === id) {
          options[i].setAttribute('data-email', email);
          options[i].setAttribute('data-password', password);
          select.selectedIndex = i;
          break;
        }
      }
    }

    // 关闭下拉菜单
    const dropdown = document.getElementById('bindCardAccountDropdown');
    if (dropdown) {
      dropdown.style.display = 'none';
    }

    // 保存选中的账号ID
    this.config.selectedAccountId = id;
  },

  /**
   * 切换页面账号下拉菜单显示状态（每次打开时刷新账号列表）
   */
  async togglePageAccountDropdown() {
    const dropdown = document.getElementById('autoBindAccountDropdown');
    if (dropdown) {
      const isVisible = dropdown.style.display !== 'none';
      if (isVisible) {
        // 关闭下拉菜单
        dropdown.style.display = 'none';
      } else {
        // 打开下拉菜单前先刷新账号列表
        await this.loadPageAccountList();
        dropdown.style.display = 'block';
      }
    }
  },

  /**
   * 选择页面账号（自定义下拉菜单）
   */
  selectPageAccount(id, email, password) {
    const label = id ? email : '-- 请选择账号 --';

    // 更新显示标签
    const labelEl = document.getElementById('autoBindAccountLabel');
    if (labelEl) {
      labelEl.textContent = label;
      labelEl.style.color = id ? 'var(--text-main, #1d1d1f)' : '#86868b';
    }

    // 更新隐藏的select值
    const select = document.getElementById('autoBindAccountSelect');
    if (select) {
      select.value = id;
    }

    // 关闭下拉菜单
    const dropdown = document.getElementById('autoBindAccountDropdown');
    if (dropdown) {
      dropdown.style.display = 'none';
    }

    // 保存选中的账号
    this.selectedAccount = id ? { id, email, password } : null;
    this.config.selectedAccountId = id;
    this.saveConfig();
  },

  /**
   * 加载页面账号列表（用于自动绑卡页面的自定义下拉菜单）
   */
  async loadPageAccountList() {
    try {
      const result = await window.ipcRenderer.invoke('get-accounts');
      const accounts = result.success ? result.accounts : [];

      // 仅显示Free账号
      const freeAccounts = accounts.filter(acc =>
        acc.type === 'Free' || acc.type === 'Trial' || !acc.type
      );

      const dropdown = document.getElementById('autoBindAccountDropdown');
      const select = document.getElementById('autoBindAccountSelect');

      if (!dropdown || !select) return;

      // 构建下拉菜单选项HTML
      let optionsHtml = `
        <div class="custom-select-option" data-value="" onclick="AutoBindCard.selectPageAccount('', '', '')"
             style="padding: 10px 14px; cursor: pointer; border-bottom: 1px solid rgba(0,0,0,0.05); color: #86868b;">
          -- 请选择账号 --
        </div>
      `;

      // 构建隐藏select的选项
      let selectOptionsHtml = '<option value="">-- 请选择账号 --</option>';

      freeAccounts.forEach(acc => {
        optionsHtml += `
          <div class="custom-select-option" data-value="${this.escapeHtml(acc.id)}" 
               onclick="AutoBindCard.selectPageAccount('${this.escapeHtml(acc.id)}', '${this.escapeHtml(acc.email)}', '${this.escapeHtml(acc.password || '')}')"
               style="padding: 10px 14px; cursor: pointer; border-bottom: 1px solid rgba(0,0,0,0.05);">
            <div style="display: flex; align-items: center; gap: 8px;">
              <i data-lucide="user" style="width: 14px; height: 14px; color: var(--primary, #8DA399);"></i>
              <span style="color: var(--text-main, #1d1d1f); font-size: 13px;">${this.escapeHtml(acc.email)}</span>
            </div>
          </div>
        `;
        selectOptionsHtml += `<option value="${this.escapeHtml(acc.id)}" data-email="${this.escapeHtml(acc.email)}" data-password="${this.escapeHtml(acc.password || '')}">${this.escapeHtml(acc.email)}</option>`;
      });

      dropdown.innerHTML = optionsHtml;
      select.innerHTML = selectOptionsHtml;

      // 初始化图标
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }

      // 恢复之前选中的账号
      if (this.config.selectedAccountId) {
        const savedAccount = freeAccounts.find(acc => acc.id === this.config.selectedAccountId);
        if (savedAccount) {
          this.selectPageAccount(savedAccount.id, savedAccount.email, savedAccount.password || '');
        }
      }
    } catch (e) {
      console.error('[自动绑卡] 加载账号列表失败:', e);
    }
  },

  /**
   * 切换卡片模式
   */
  switchCardMode(mode) {
    this.config.cardMode = mode;
    document.getElementById('cardBinMode').style.display = mode === 'bin' ? 'block' : 'none';
    document.getElementById('cardFullMode').style.display = mode === 'full' ? 'block' : 'none';
  },

  /**
   * 随机生成账单信息
   */
  randomizeBilling() {
    const name = this.generateRandomName();
    const address = this.generateRandomAddress();

    document.getElementById('bindCardName').value = name;
    document.getElementById('bindCardCountry').value = address.country;
    document.getElementById('bindCardState').value = address.province || '';
    document.getElementById('bindCardCity').value = address.city;
    document.getElementById('bindCardPostalCode').value = address.postalCode;
    document.getElementById('bindCardAddress').value = address.address;

    this.config.billingName = name;
    this.config.billingCountry = address.country;
    this.config.billingState = address.province || '';
    this.config.billingCity = address.city;
    this.config.billingPostalCode = address.postalCode;
    this.config.billingAddress = address.address;
  },

  /**
   * 设置绑卡按钮的加载状态（复用方法，避免代码重复）
   * @param {string} btnId - 按钮元素ID
   * @param {boolean} loading - 是否处于加载状态
   */
  setBindButtonLoading(btnId, loading = false) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.disabled = loading;
    btn.innerHTML = loading
      ? '<i data-lucide="loader-2" style="width: 16px; height: 16px; animation: spin 1s linear infinite;"></i> 处理中...'
      : '<i data-lucide="play" style="width: 16px; height: 16px;"></i> 开始绑卡';
    if (typeof lucide !== 'undefined') lucide.createIcons();
  },

  /**
   * 更新状态显示
   */
  updateStatus(message, type = 'info') {
    const statusEl = document.getElementById('bindCardStatus');
    const textEl = document.getElementById('bindCardStatusText');
    const spinnerEl = document.getElementById('bindCardSpinner');

    if (!statusEl) return;

    statusEl.style.display = 'block';
    textEl.textContent = message;

    if (type === 'success') {
      statusEl.style.background = '#f0fdf4';
      statusEl.style.borderColor = '#86efac';
      spinnerEl.style.display = 'none';
    } else if (type === 'error') {
      statusEl.style.background = '#fef2f2';
      statusEl.style.borderColor = '#fecaca';
      spinnerEl.style.display = 'none';
    } else {
      statusEl.style.background = '#f0f9ff';
      statusEl.style.borderColor = '#bae6fd';
      spinnerEl.style.display = 'block';
    }

    // 刷新图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }
  },

  /**
   * 开始绑卡
   */
  async startBindCard() {
    // 获取选中的账号（增加空值和边界检查）
    const accountSelect = document.getElementById('bindCardAccount');
    const selectedOption = accountSelect?.options?.length > 0 && accountSelect.selectedIndex >= 0
      ? accountSelect.options[accountSelect.selectedIndex]
      : null;

    if (!selectedOption || !selectedOption.value) {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('请先选择账号', 'warning');
      }
      return;
    }

    // 绑卡限制已移除 - 高级用户无限制使用

    const email = selectedOption.getAttribute('data-email');
    const password = selectedOption.getAttribute('data-password');
    const accountId = selectedOption.value;

    // 保存配置（包括账号选择）
    this.config.selectedAccountId = accountId;
    this.config.billingName = document.getElementById('bindCardName').value;
    this.config.billingCountry = document.getElementById('bindCardCountry').value;
    this.config.billingState = document.getElementById('bindCardState').value;
    this.config.billingCity = document.getElementById('bindCardCity').value;
    this.config.billingPostalCode = document.getElementById('bindCardPostalCode').value;
    this.config.billingAddress = document.getElementById('bindCardAddress').value;

    if (this.config.cardMode === 'bin') {
      this.config.cardBin = document.getElementById('bindCardBin').value;
    } else {
      this.config.cardNumber = document.getElementById('bindCardNumber').value;
      this.config.cardExpMonth = document.getElementById('bindCardExpMonth').value;
      this.config.cardExpYear = document.getElementById('bindCardExpYear').value;
      this.config.cardCvv = document.getElementById('bindCardCvv').value;
    }

    this.saveConfig();

    // 验证必填项
    if (!this.config.billingName) {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('请填写持卡人姓名', 'warning');
      }
      return;
    }

    // 禁用按钮
    const btn = document.getElementById('startBindCardBtn');
    btn.disabled = true;
    btn.innerHTML = '<i data-lucide="loader-2" style="width: 16px; height: 16px; animation: spin 1s linear infinite;"></i> 处理中...';
    if (typeof lucide !== 'undefined') lucide.createIcons();

    try {
      // 1. 准备卡片信息
      let cardInfo;
      if (this.config.cardMode === 'bin') {
        cardInfo = this.generateCardInfo();
      } else if (this.config.cardMode === 'batch') {
        const batchCard = this.getNextBatchCard();
        if (!batchCard) {
          this.updateStatus('批量卡片列表为空，请先导入卡片', 'error');
          btn.disabled = false;
          btn.innerHTML = '<i data-lucide="play" style="width: 16px; height: 16px;"></i> 开始绑卡';
          if (typeof lucide !== 'undefined') lucide.createIcons();
          return;
        }
        cardInfo = batchCard;
      } else {
        cardInfo = {
          cardNumber: this.config.cardNumber,
          month: this.config.cardExpMonth,
          year: this.config.cardExpYear,
          cvv: this.config.cardCvv
        };
      }

      // 2. 准备账单信息
      const billingInfo = {
        name: this.config.billingName,
        country: this.config.billingCountry,
        province: this.config.billingState,
        city: this.config.billingCity,
        district: this.config.billingDistrict,
        address: this.config.billingAddress,
        address2: this.config.billingAddress2,
        postalCode: this.config.billingPostalCode
      };

      // 3. 人机验证 - 使用内嵌验证弹窗
      let token = null;
      let cookies = null;

      try {
        // 使用内嵌验证弹窗获取 token
        const tokenResult = await TurnstileService.getToken();
        if (tokenResult.success && tokenResult.token) {
          token = tokenResult.token;
          cookies = tokenResult.cookies || '';
          console.log('[绑卡] Turnstile 验证成功');
        } else {
          throw new Error(tokenResult.error || '验证失败');
        }
      } catch (e) {
        // 用户取消或验证失败
        throw e;
      }

      // 根据填写模式区分处理
      if (this.config.fillMode === 'auto') {
        // ========== 自动填写模式 ==========
        this.updateStatus('正在获取支付链接...');

        // 先获取支付链接
        const linkResult = await window.ipcRenderer.invoke('get-payment-link', {
          email,
          password,
          turnstileToken: token,
          cookies
        });

        if (linkResult.success && linkResult.paymentLink) {
          this.updateStatus('正在自动填写表单...');

          // 调用auto-fill-payment自动填写表单
          const fillResult = await window.ipcRenderer.invoke('auto-fill-payment', {
            paymentLink: linkResult.paymentLink,
            card: cardInfo,
            billing: billingInfo
          });

          if (fillResult.success) {
            this.updateStatus('表单已自动填写，请在浏览器中确认提交', 'success');
            // 显示卡片信息供用户核对
            this.showCardInfoToast(cardInfo, billingInfo);
          } else {
            // 自动填写失败，降级为手动模式
            this.updateStatus(`自动填写失败: ${fillResult.error}，请手动填写`, 'warning');
            this.showCardInfoToast(cardInfo, billingInfo);
          }
        } else {
          this.updateStatus(linkResult.error || '获取支付链接失败', 'error');
        }

      } else {
        // ========== 手动填写模式 ==========
        this.updateStatus('正在打开浏览器...');

        const linkResult = await window.ipcRenderer.invoke('get-payment-link', {
          email,
          password,
          turnstileToken: token,
          cookies
        });

        if (linkResult.success) {
          if (linkResult.paymentLink) {
            // 链接已打开,显示卡片信息供用户手动填写
            this.updateStatus('支付页面已打开，请手动填写以下信息', 'success');
            this.showCardInfoToast(cardInfo, billingInfo);
          } else if (linkResult.needManualVerify) {
            // 需要手动验证
            this.updateStatus('请在浏览器中完成验证码后手动填写卡片信息', 'success');
            this.showCardInfoToast(cardInfo, billingInfo);
          }
        } else {
          this.updateStatus(linkResult.error || '绑卡失败', 'error');
        }
      }

    } catch (error) {
      this.updateStatus('绑卡失败: ' + error.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="play" style="width: 16px; height: 16px;"></i> 开始绑卡';
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }
  },

  /**
   * 使用toast显示卡片信息（供用户复制填写）
   * 替换原来的卡片弹窗
   */
  showCardInfoToast(cardInfo, billingInfo) {
    // 创建自定义toast显示卡片信息（带复制功能）
    this.showCopyableToast('卡片信息', [
      { label: '卡号', value: cardInfo.cardNumber },
      { label: '有效期', value: `${cardInfo.month}/${cardInfo.year}` },
      { label: 'CVV', value: cardInfo.cvv }
    ], 'info', 12000);

    // 延迟显示账单信息
    setTimeout(() => {
      const billingItems = [
        { label: '姓名', value: billingInfo.name },
        { label: '国家', value: billingInfo.country }
      ];
      if (billingInfo.province || billingInfo.state) billingItems.push({ label: '省/州', value: billingInfo.province || billingInfo.state });
      if (billingInfo.city) billingItems.push({ label: '城市', value: billingInfo.city });
      if (billingInfo.district) billingItems.push({ label: '地区', value: billingInfo.district });
      if (billingInfo.address) billingItems.push({ label: '地址', value: billingInfo.address });
      if (billingInfo.address2) billingItems.push({ label: '地址2', value: billingInfo.address2 });
      if (billingInfo.postalCode) billingItems.push({ label: '邮编', value: billingInfo.postalCode });

      this.showCopyableToast('账单信息', billingItems, 'info', 12000);
    }, 500);

    // 显示提示信息
    setTimeout(() => {
      if (typeof window.showToast === 'function') {
        window.showToast('请在浏览器支付页面中填写以上信息\n点击右侧复制按钮可复制到剪贴板', 'warning', 8000);
      }
    }, 1000);
  },

  /**
   * 显示可复制的toast（包含多个可复制项）
   */
  showCopyableToast(title, items, type = 'info', duration = 10000) {
    // 创建toast容器（如果不存在）
    let toastContainer = document.getElementById('toast-container');
    if (!toastContainer) {
      toastContainer = document.createElement('div');
      toastContainer.id = 'toast-container';
      toastContainer.style.cssText = `
        position: fixed;
        top: 80px;
        right: 20px;
        z-index: 10000;
        display: flex;
        flex-direction: column;
        gap: 12px;
        pointer-events: none;
      `;
      document.body.appendChild(toastContainer);
    }

    // 添加动画样式（如果还没有）
    if (!document.getElementById('toast-animations')) {
      const style = document.createElement('style');
      style.id = 'toast-animations';
      style.textContent = `
        @keyframes slideInRight {
          from {
            transform: translateX(100%);
            opacity: 0;
          }
          to {
            transform: translateX(0);
            opacity: 1;
          }
        }
        @keyframes slideOutRight {
          from {
            transform: translateX(0);
            opacity: 1;
          }
          to {
            transform: translateX(100%);
            opacity: 0;
          }
        }
      `;
      document.head.appendChild(style);
    }

    // 创建toast元素
    const toast = document.createElement('div');
    const bgColor = type === 'error' ? '#fee' : type === 'success' ? '#efe' : '#fff';
    const borderColor = type === 'error' ? '#fcc' : type === 'success' ? '#cfc' : '#ddd';
    const leftBorderColor = type === 'error' ? '#f33' : type === 'success' ? '#3c3' : '#007aff';

    toast.style.cssText = `
      background: ${bgColor};
      border: 1px solid ${borderColor};
      border-left: 4px solid ${leftBorderColor};
      border-radius: 8px;
      padding: 14px 18px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
      max-width: 400px;
      min-width: 300px;
      pointer-events: auto;
      animation: slideInRight 0.3s ease-out;
    `;

    // 构建内容HTML（使用escapeHtml防止XSS）
    let itemsHTML = '';
    items.forEach(item => {
      const safeValue = this.escapeHtml(item.value);
      const safeLabel = this.escapeHtml(item.label);
      itemsHTML += `
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; padding: 6px 0; border-bottom: 1px solid rgba(0,0,0,0.05);">
          <div style="flex: 1;">
            <span style="color: #64748b; font-size: 12px; margin-right: 8px;">${safeLabel}：</span>
            <code style="background: rgba(0,0,0,0.05); padding: 2px 6px; border-radius: 4px; font-family: monospace; font-size: 13px;">${safeValue}</code>
          </div>
          <button data-copy-value="${safeValue}" onclick="AutoBindCard.copyText(this.dataset.copyValue)" style="background: #007aff; color: white; border: none; cursor: pointer; padding: 4px 8px; border-radius: 4px; font-size: 11px; margin-left: 8px; white-space: nowrap;" title="复制${safeLabel}">
            <i data-lucide="copy" style="width: 12px; height: 12px;"></i>
          </button>
        </div>
      `;
    });

    const iconMap = {
      success: '<i data-lucide="check-circle" style="width: 18px; height: 18px; color: #10b981; margin-right: 10px;"></i>',
      error: '<i data-lucide="x-circle" style="width: 18px; height: 18px; color: #ef4444; margin-right: 10px;"></i>',
      info: '<i data-lucide="info" style="width: 18px; height: 18px; color: #007aff; margin-right: 10px;"></i>',
      warning: '<i data-lucide="alert-triangle" style="width: 18px; height: 18px; color: #f59e0b; margin-right: 10px;"></i>'
    };

    toast.innerHTML = `
      <div style="display: flex; align-items: flex-start; margin-bottom: 8px;">
        ${iconMap[type] || iconMap.info}
        <div style="flex: 1; font-weight: 600; font-size: 14px; color: #1d1d1f;">${title}</div>
        <button style="margin-left: 12px; background: transparent; border: none; cursor: pointer; color: #888; padding: 0; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center;" onclick="this.parentElement.parentElement.remove()">
          <i data-lucide="x" style="width: 14px; height: 14px;"></i>
        </button>
      </div>
      <div style="max-height: 300px; overflow-y: auto;">
        ${itemsHTML}
      </div>
    `;

    toastContainer.appendChild(toast);

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 自动移除
    setTimeout(() => {
      toast.style.animation = 'slideOutRight 0.3s ease-out';
      setTimeout(() => {
        if (toast.parentNode) {
          toast.remove();
        }
      }, 300);
    }, duration);

    return toast;
  },

  /**
   * 复制文本到剪贴板
   */
  async copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('已复制', 'success', 1500);
      }
    } catch (e) {
      console.error('复制失败:', e);
    }
  },

  /**
   * 刷新账号列表（页面视图）
   * 只显示 free 账号或账号类型为空的账号
   */
  async refreshAccountList() {
    const select = document.getElementById('autoBindAccountSelect');
    if (!select) return;

    const result = await window.ipcRenderer.invoke('get-accounts');
    const allAccounts = result.success ? result.accounts : [];

    // 只保留 free 账号或账号类型为空的账号（字段名是 type）
    const accounts = allAccounts.filter(acc => {
      const accountType = (acc.type || '').toLowerCase().trim();
      return !accountType || accountType === 'free';
    });

    select.innerHTML = '<option value="">-- 请选择账号 --</option>';

    // 恢复之前选中的账号
    accounts.forEach((acc, index) => {
      const option = document.createElement('option');
      option.value = acc.id;
      option.setAttribute('data-email', acc.email);
      option.setAttribute('data-password', acc.password);
      const typeLabel = acc.type ? ` (${acc.type})` : ' (未知)';
      option.textContent = acc.email + typeLabel;

      // 如果是保存的账号ID，设置为选中
      if (this.config.selectedAccountId && acc.id === this.config.selectedAccountId) {
        option.selected = true;
      }

      select.appendChild(option);
    });

    // 强制应用自定义样式（确保样式被正确应用）
    this.applyAccountSelectStyles();

    // 静默加载，不显示弹窗
    console.log(`[自动绑卡] 已加载 ${accounts.length} 个可绑卡账号（共 ${allAccounts.length} 个）`);
  },

  /**
   * 强制应用账号选择下拉框的自定义样式
   */
  applyAccountSelectStyles() {
    const select = document.getElementById('autoBindAccountSelect');
    if (!select) return;

    // 确保样式类被应用
    select.classList.add('account-select-custom');

    // 强制应用关键样式（作为备用方案）
    const computedStyle = getComputedStyle(document.documentElement);
    const candyBlue = computedStyle.getPropertyValue('--candy-blue') || '#B4D8E7';
    const glassBg = computedStyle.getPropertyValue('--glass-bg') || 'rgba(255, 255, 255, 0.7)';
    const glassBorder = computedStyle.getPropertyValue('--glass-border') || 'rgba(255, 255, 255, 0.5)';

    // 设置关键样式属性
    select.style.setProperty('-webkit-appearance', 'none', 'important');
    select.style.setProperty('-moz-appearance', 'none', 'important');
    select.style.setProperty('appearance', 'none', 'important');
    select.style.setProperty('background-color', glassBg.trim(), 'important');
    select.style.setProperty('backdrop-filter', 'blur(12px)', 'important');
    select.style.setProperty('-webkit-backdrop-filter', 'blur(12px)', 'important');
    select.style.setProperty('border', `1.5px solid ${glassBorder.trim()}`, 'important');
    select.style.setProperty('border-radius', 'var(--radius-sm)', 'important');
    select.style.setProperty('padding', '12px 40px 12px 14px', 'important');
    select.style.setProperty('font-size', '13px', 'important');
    select.style.setProperty('font-weight', '500', 'important');
    select.style.setProperty('cursor', 'pointer', 'important');
    select.style.setProperty('box-shadow', '0 2px 4px rgba(0, 0, 0, 0.04)', 'important');

    // 设置自定义下拉箭头
    const arrowSvg = encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='#8DA399' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'></polyline></svg>`);
    select.style.setProperty('background-image', `url("data:image/svg+xml,${arrowSvg}")`, 'important');
    select.style.setProperty('background-repeat', 'no-repeat', 'important');
    select.style.setProperty('background-position', 'right 14px center', 'important');
    select.style.setProperty('background-size', '14px', 'important');
  },

  // 批量导入的卡片列表
  batchCardList: [],
  // 当前轮询索引
  batchCardIndex: 0,

  /**
   * 切换卡片模式（页面视图）
   */
  async switchCardModeView(mode) {
    // 防重复调用：如果正在处理 advanced 模式的权限检查，直接返回
    if (this._isCheckingAdvancedPermission) {
      return;
    }

    // 高级模式权限检查
    if (mode === 'advanced') {
      // 设置标志，防止重复调用
      this._isCheckingAdvancedPermission = true;

      try {
        const membershipResult = await window.ipcRenderer.invoke('get-membership-status');
        const membershipData = membershipResult.success ? membershipResult.data.membershipData : {};

        if (window.MembershipManager && !window.MembershipManager.isVipMember(membershipData)) {
          // 只弹出一个温馨提示弹窗，点击"知道啦"后关闭弹窗并弹出激活高级模式弹窗
          if (typeof showCustomAlert === 'function') {
            showCustomAlert(
              '服务器卡功能为高级功能，服务器卡将直接从服务器中获取支付卡进行绑卡操作，该方案由群主进行统一维护和管理，会定期更新和调试，但受限于个人电脑环境 IP 等方面影响，仍然不能保证百分百成功，请注意合规使用！',
              '温馨提示',
              '知道啦',
              () => {
                // 弹窗关闭后的回调：弹出激活高级模式弹窗
                if (typeof showMembershipUpgradeModal === 'function') {
                  showMembershipUpgradeModal();
                }
                // 清除标志
                this._isCheckingAdvancedPermission = false;
              }
            );
          } else if (typeof showCenterMessage === 'function') {
            showCenterMessage('该功能仅限高级用户使用', 'warning');
            this._isCheckingAdvancedPermission = false;
          }

          // 切回默认模式
          setTimeout(() => {
            this.switchCardModeView('bin');
            // 延迟清除标志，确保 bin 模式切换完成
            setTimeout(() => {
              this._isCheckingAdvancedPermission = false;
            }, 200);
          }, 100);
          return;
        } else {
          // 是高级用户，清除标志并继续
          this._isCheckingAdvancedPermission = false;
        }
      } catch (error) {
        console.error('检查授权状态失败:', error);
        this._isCheckingAdvancedPermission = false;
      }
    } else {
      // 非 advanced 模式，清除标志（如果存在）
      this._isCheckingAdvancedPermission = false;
    }

    document.getElementById('autoBindBinMode').style.display = mode === 'bin' ? 'block' : 'none';
    document.getElementById('autoBindFullMode').style.display = mode === 'full' ? 'block' : 'none';
    const batchModeEl = document.getElementById('autoBindBatchMode');
    if (batchModeEl) batchModeEl.style.display = mode === 'batch' ? 'block' : 'none';
    const advancedModeEl = document.getElementById('autoBindAdvancedMode');
    if (advancedModeEl) advancedModeEl.style.display = mode === 'advanced' ? 'block' : 'none';

    this.config.cardMode = mode;

    // 更新 radio 按钮选中状态
    const binRadio = document.querySelector('input[name="autoBindCardMode"][value="bin"]');
    const fullRadio = document.querySelector('input[name="autoBindCardMode"][value="full"]');
    const batchRadio = document.querySelector('input[name="autoBindCardMode"][value="batch"]');
    const advancedRadio = document.querySelector('input[name="autoBindCardMode"][value="advanced"]');
    if (binRadio) binRadio.checked = mode === 'bin';
    if (fullRadio) fullRadio.checked = mode === 'full';
    if (batchRadio) batchRadio.checked = mode === 'batch';
    if (advancedRadio) advancedRadio.checked = mode === 'advanced';

    // 自动保存配置
    this.saveConfig();
  },


  /**
   * 解析批量卡片信息
   */
  parseBatchCards() {
    const textarea = document.getElementById('autoBindBatchCards');
    const countEl = document.getElementById('autoBindBatchCount');
    if (!textarea) return;

    const lines = textarea.value.trim().split('\n').filter(line => line.trim());
    const validCards = [];
    const errors = [];

    lines.forEach((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      // 支持 | 或 / 或空格分隔
      const parts = trimmed.split(/[|\/\s]+/);
      if (parts.length < 4) {
        errors.push(`第${index + 1}行: 格式错误`);
        return;
      }

      const cardNumber = parts[0].replace(/\D/g, '');
      let month = parts[1].replace(/\D/g, '');
      let year = parts[2].replace(/\D/g, '');
      const cvv = parts[3].replace(/\D/g, '');

      // 验证卡号长度
      if (cardNumber.length < 13 || cardNumber.length > 19) {
        errors.push(`第${index + 1}行: 卡号长度不正确`);
        return;
      }

      // 处理月份（确保2位）
      if (month.length === 1) month = '0' + month;
      // 处理年份（转为2位）
      if (year.length === 4) year = year.slice(-2);

      validCards.push({
        cardNumber,
        month,
        year,
        cvv
      });
    });

    // 更新批量卡片列表
    this.batchCardList = validCards;
    this.batchCardIndex = 0;

    // 保存批量卡片文本到配置（自动保存）
    if (textarea) {
      this.config.batchCardText = textarea.value || '';
      // 自动保存配置
      this.saveConfig();
    }

    // 更新显示
    if (countEl) {
      countEl.textContent = `${validCards.length} 张卡`;
      if (validCards.length > 0) {
        countEl.style.color = '#34c759';
        countEl.style.background = 'rgba(52, 199, 89, 0.15)';
      } else {
        countEl.style.color = 'var(--candy-blue)';
        countEl.style.background = 'rgba(180, 216, 231, 0.2)';
      }
    }

    // 显示结果
    if (errors.length > 0) {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage(`解析完成: ${validCards.length} 张有效, ${errors.length} 张错误`, 'warning');
      }
      console.warn('批量卡片解析错误:', errors);
    } else if (validCards.length > 0) {
      // 解析成功，不显示弹窗提示
    } else {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('未找到有效卡片', 'warning');
      }
    }

    return validCards;
  },

  /**
   * 清空批量卡片
   */
  clearBatchCards() {
    const textarea = document.getElementById('autoBindBatchCards');
    const countEl = document.getElementById('autoBindBatchCount');
    if (textarea) textarea.value = '';
    if (countEl) {
      countEl.textContent = '0 张卡';
      countEl.style.color = 'var(--candy-blue)';
      countEl.style.background = 'rgba(180, 216, 231, 0.2)';
    }
    this.batchCardList = [];
    this.batchCardIndex = 0;
    // 清空配置中的批量卡片文本
    this.config.batchCardText = '';
    // 保存配置
    this.saveConfig();
    if (typeof showCenterMessage === 'function') {
      showCenterMessage('已清空批量卡片', 'info');
    }
  },

  /**
   * 获取下一张批量卡片（轮询）
   */
  getNextBatchCard() {
    if (this.batchCardList.length === 0) return null;
    const card = this.batchCardList[this.batchCardIndex];
    this.batchCardIndex = (this.batchCardIndex + 1) % this.batchCardList.length;
    return card;
  },

  /**
   * 解析粘贴的卡片信息
   * 支持格式: 卡号|月份|年份|CVV (如: 5598880380486821|06|2030|331)
   */
  parseCardInfo() {
    const pasteInput = document.getElementById('autoBindCardPaste');
    if (!pasteInput || !pasteInput.value.trim()) {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('请先粘贴卡片信息', 'warning');
      }
      return;
    }

    const rawValue = pasteInput.value.trim();
    // 支持 | 或 / 或空格分隔
    const parts = rawValue.split(/[|\/\s]+/);

    if (parts.length < 4) {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('格式错误，请使用: 卡号|月份|年份|CVV', 'error');
      }
      return;
    }

    const cardNumber = parts[0].replace(/\D/g, ''); // 只保留数字
    let month = parts[1].replace(/\D/g, '');
    let year = parts[2].replace(/\D/g, '');
    const cvv = parts[3].replace(/\D/g, '');

    // 验证卡号长度
    if (cardNumber.length < 13 || cardNumber.length > 19) {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('卡号长度不正确', 'error');
      }
      return;
    }

    // 处理月份（确保2位）
    if (month.length === 1) month = '0' + month;

    // 处理年份（转为2位）
    if (year.length === 4) year = year.slice(-2);

    // 填充到输入框
    document.getElementById('autoBindCardNumber').value = cardNumber;
    document.getElementById('autoBindExpMonth').value = month;
    document.getElementById('autoBindExpYear').value = year;
    document.getElementById('autoBindCvv').value = cvv;

    // 清空粘贴框
    pasteInput.value = '';

    if (typeof showCenterMessage === 'function') {
      showCenterMessage('卡片信息解析成功', 'success');
    }
  },

  /**
   * 获取账单输入框元素的缓存引用（减少重复DOM查询）
   * @returns {Object} 包含所有账单输入框元素的对象
   */
  getBillingElements() {
    return {
      name: document.getElementById('autoBindName'),
      country: document.getElementById('autoBindCountry'),
      countrySelect: document.getElementById('autoBindCountrySelect'),
      province: document.getElementById('autoBindProvince'),
      city: document.getElementById('autoBindCity'),
      district: document.getElementById('autoBindDistrict'),
      postalCode: document.getElementById('autoBindPostalCode'),
      address: document.getElementById('autoBindAddress'),
      address2: document.getElementById('autoBindAddress2'),
      // 模式控制元素
      randomLabel: document.getElementById('billingModeRandomLabel'),
      customLabel: document.getElementById('billingModeCustomLabel'),
      randomRadio: document.getElementById('billingModeRandom'),
      customRadio: document.getElementById('billingModeCustom'),
      modeHint: document.getElementById('billingModeHint'),
      randomizeBtn: document.getElementById('randomizeBillingBtn')
    };
  },

  /**
   * 切换账单模式（random/custom）
   */
  switchBillingMode(mode) {
    this.config.billingMode = mode;

    // 使用辅助方法获取元素引用，减少重复DOM查询
    const els = this.getBillingElements();
    const { name: nameInput, country: countryInput, countrySelect, province: provinceInput,
      city: cityInput, district: districtInput, postalCode: postalCodeInput,
      address: addressInput, address2: address2Input,
      randomLabel, customLabel, randomRadio, customRadio, modeHint, randomizeBtn } = els;

    if (mode === 'random') {
      // 随机模式：输入框设为只读（预览），显示重新生成按钮，国家使用下拉框
      if (randomLabel) {
        randomLabel.style.borderColor = '#007aff';
        randomLabel.style.background = '#f0f7ff';
      }
      if (customLabel) {
        customLabel.style.borderColor = '#ddd';
        customLabel.style.background = 'transparent';
      }
      if (randomRadio) randomRadio.checked = true;
      if (customRadio) customRadio.checked = false;

      // 随机模式：国家使用下拉框，其他输入框只读
      if (countrySelect) {
        countrySelect.style.display = 'block';
        // 设置当前值（优先使用下拉框已有值，否则使用输入框值，最后使用配置值）
        const currentCountry = countrySelect.value || countryInput?.value || this.config.billingCountry || 'CN';
        countrySelect.value = currentCountry;
        // 设置下拉框样式（可编辑）
        countrySelect.style.cssText = 'display: block; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); cursor: pointer; color: #1d1d1f; width: 100%; padding: 8px 12px; border: 1px solid #ddd; border-radius: 8px; font-size: 14px;';
      }
      if (countryInput) {
        countryInput.style.display = 'none';
      }

      // 设置其他输入框为只读
      if (nameInput) nameInput.readOnly = true;
      if (provinceInput) provinceInput.readOnly = true;
      if (cityInput) cityInput.readOnly = true;
      if (districtInput) districtInput.readOnly = true;
      if (postalCodeInput) postalCodeInput.readOnly = true;
      if (addressInput) addressInput.readOnly = true;
      if (address2Input) address2Input.readOnly = true;

      // 设置样式（只读状态）
      const readonlyStyle = 'background: #f5f5f7; cursor: not-allowed; color: #86868b;';
      if (nameInput) nameInput.style.cssText = readonlyStyle;
      if (provinceInput) provinceInput.style.cssText = readonlyStyle;
      if (cityInput) cityInput.style.cssText = readonlyStyle;
      if (districtInput) districtInput.style.cssText = readonlyStyle;
      if (postalCodeInput) postalCodeInput.style.cssText = readonlyStyle;
      if (addressInput) addressInput.style.cssText = readonlyStyle;
      if (address2Input) address2Input.style.cssText = readonlyStyle;

      // 更新提示和按钮
      if (modeHint) modeHint.textContent = '每次绑卡时将自动随机生成账单信息（仅预览，不保存）';
      if (randomizeBtn) randomizeBtn.style.display = 'inline-flex';

      // 随机生成一次作为预览
      this.randomizeBillingView();
    } else {
      // 自定义模式：输入框可编辑，隐藏重新生成按钮，国家使用文本输入框
      if (randomLabel) {
        randomLabel.style.borderColor = '#ddd';
        randomLabel.style.background = 'transparent';
      }
      if (customLabel) {
        customLabel.style.borderColor = '#34c759';
        customLabel.style.background = '#f0fdf4';
      }
      if (randomRadio) randomRadio.checked = false;
      if (customRadio) customRadio.checked = true;

      // 自定义模式：国家使用文本输入框
      if (countrySelect) {
        countrySelect.style.display = 'none';
      }
      if (countryInput) {
        countryInput.style.display = 'block';
        countryInput.readOnly = false;
      }

      // 设置所有输入框为可编辑
      if (nameInput) nameInput.readOnly = false;
      if (provinceInput) provinceInput.readOnly = false;
      if (cityInput) cityInput.readOnly = false;
      if (districtInput) districtInput.readOnly = false;
      if (postalCodeInput) postalCodeInput.readOnly = false;
      if (addressInput) addressInput.readOnly = false;
      if (address2Input) address2Input.readOnly = false;

      // 恢复正常样式（可编辑状态）
      const editableStyle = 'background: var(--glass-bg, rgba(255, 255, 255, 0.65)); cursor: text; color: #1d1d1f;';
      if (nameInput) nameInput.style.cssText = editableStyle;
      if (countryInput) countryInput.style.cssText = editableStyle;
      if (provinceInput) provinceInput.style.cssText = editableStyle;
      if (cityInput) cityInput.style.cssText = editableStyle;
      if (districtInput) districtInput.style.cssText = editableStyle;
      if (postalCodeInput) postalCodeInput.style.cssText = editableStyle;
      if (addressInput) addressInput.style.cssText = editableStyle;
      if (address2Input) address2Input.style.cssText = editableStyle;

      // 更新提示和按钮
      if (modeHint) modeHint.textContent = '请输入账单信息（将保存到配置）';
      if (randomizeBtn) randomizeBtn.style.display = 'none';

      // 如果切换到自定义模式且输入框为空，随机生成一次作为初始值
      // 检查输入框是否有值，而不是检查 config（因为用户可能刚输入但还没保存）
      const hasValue = nameInput && nameInput.value && nameInput.value.trim();
      if (!hasValue) {
        this.randomizeBillingView();
        // 生成后立即设为可编辑（randomizeBillingView 可能会设置只读，需要恢复）
        if (nameInput) nameInput.readOnly = false;
        if (countryInput) {
          countryInput.readOnly = false;
          countryInput.style.display = 'block';
        }
        if (provinceInput) provinceInput.readOnly = false;
        if (cityInput) cityInput.readOnly = false;
        if (districtInput) districtInput.readOnly = false;
        if (postalCodeInput) postalCodeInput.readOnly = false;
        if (addressInput) addressInput.readOnly = false;
        if (address2Input) address2Input.readOnly = false;
        // 恢复可编辑样式
        if (nameInput) nameInput.style.cssText = editableStyle;
        if (countryInput) countryInput.style.cssText = editableStyle;
        if (provinceInput) provinceInput.style.cssText = editableStyle;
        if (cityInput) cityInput.style.cssText = editableStyle;
        if (districtInput) districtInput.style.cssText = editableStyle;
        if (postalCodeInput) postalCodeInput.style.cssText = editableStyle;
        if (addressInput) addressInput.style.cssText = editableStyle;
        if (address2Input) address2Input.style.cssText = editableStyle;
      }
    }

    // 初始化图标
    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }
  },

  /**
   * 国家选择改变时的处理（随机模式下使用）
   */
  onCountryChange(countryCode) {
    this.config.billingCountry = countryCode;
    // 更新文本输入框的值（用于显示）
    const countryInput = document.getElementById('autoBindCountry');
    if (countryInput) {
      countryInput.value = countryCode;
    }
    // 保存配置（保存国家选择，但不保存其他账单信息）
    this.saveConfig();
    // 重新生成账单信息预览
    this.randomizeBillingView();
  },

  /**
   * 切换国家时更新表单字段（自定义模式下使用）
   */
  switchCountry(countryCode) {
    // 如果国家输入框存在，更新其值
    const countryInput = document.getElementById('autoBindCountry');
    if (countryInput && !countryInput.readOnly) {
      // 只在可编辑模式下更新（自定义模式）
      this.config.billingCountry = countryCode;
      countryInput.value = countryCode;
    }
  },

  /**
   * 切换填写模式
   */
  switchFillMode(mode) {
    this.config.fillMode = mode;

    const manualLabel = document.getElementById('manualModeLabel');
    const autoLabel = document.getElementById('autoModeLabel');
    const descEl = document.getElementById('fillModeDesc');
    const manualRadio = document.querySelector('input[name="fillMode"][value="manual"]');
    const autoRadio = document.querySelector('input[name="fillMode"][value="auto"]');

    if (manualLabel && autoLabel) {
      // 获取主题色，使用更深、更饱和的蓝色作为选中状态高亮色
      const candyBlue = getComputedStyle(document.documentElement).getPropertyValue('--candy-blue') || '#B4D8E7';
      // 选中状态使用更深、更饱和的蓝色
      const activeBlue = '#5BA3C7'; // 更深、更饱和的蓝色
      const primary = getComputedStyle(document.documentElement).getPropertyValue('--primary') || '#8DA399';
      const glassBorder = getComputedStyle(document.documentElement).getPropertyValue('--glass-border') || 'rgba(255, 255, 255, 0.5)';

      if (mode === 'manual') {
        manualLabel.style.borderColor = activeBlue;
        manualLabel.style.background = 'rgba(91, 163, 199, 0.2)'; // 与 activeBlue 匹配的背景色，透明度稍高
        const manualIcon = manualLabel.querySelector('i');
        const manualSpan = manualLabel.querySelector('span');
        if (manualIcon) manualIcon.style.color = activeBlue;
        if (manualSpan) manualSpan.style.color = activeBlue;
        autoLabel.style.borderColor = glassBorder.trim();
        autoLabel.style.background = 'transparent';
        const autoIcon = autoLabel.querySelector('i');
        const autoSpan = autoLabel.querySelector('span');
        if (autoIcon) autoIcon.style.color = '#64748b';
        if (autoSpan) autoSpan.style.color = '#64748b';
        if (manualRadio) manualRadio.checked = true;
        if (autoRadio) autoRadio.checked = false;
      } else {
        autoLabel.style.borderColor = activeBlue;
        autoLabel.style.background = 'rgba(91, 163, 199, 0.2)'; // 与 activeBlue 匹配的背景色，透明度稍高
        const autoIcon = autoLabel.querySelector('i');
        const autoSpan = autoLabel.querySelector('span');
        if (autoIcon) autoIcon.style.color = activeBlue;
        if (autoSpan) autoSpan.style.color = activeBlue;
        manualLabel.style.borderColor = glassBorder.trim();
        manualLabel.style.background = 'transparent';
        const manualIcon = manualLabel.querySelector('i');
        const manualSpan = manualLabel.querySelector('span');
        if (manualIcon) manualIcon.style.color = '#64748b';
        if (manualSpan) manualSpan.style.color = '#64748b';
        if (manualRadio) manualRadio.checked = false;
        if (autoRadio) autoRadio.checked = true;
      }
    }

    if (descEl) {
      if (mode === 'manual') {
        descEl.innerHTML = '<i data-lucide="info" style="width: 12px; height: 12px; display: inline-block; vertical-align: middle; margin-right: 4px;"></i>手动模式：打开浏览器后显示卡片信息，您需要手动复制填写';
      } else {
        descEl.innerHTML = '<i data-lucide="info" style="width: 12px; height: 12px; display: inline-block; vertical-align: middle; margin-right: 4px;"></i>自动模式：自动打开浏览器并填写卡片信息（需要安装 Chrome 浏览器）';
      }
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    // 自动保存配置
    this.saveConfig();
  },

  /**
   * 随机生成账单信息（页面视图）
   */
  randomizeBillingView() {
    // 使用辅助方法获取元素引用，减少重复DOM查询
    const els = this.getBillingElements();
    const { name: nameInput, country: countryInput, countrySelect, province: provinceInput,
      city: cityInput, district: districtInput, postalCode: postalCodeInput,
      address: addressInput, address2: address2Input } = els;

    // 获取当前选择的国家（优先从下拉框读取，如果没有则从输入框读取，最后使用默认值）
    let currentCountry = 'CN';
    if (countrySelect && countrySelect.style.display !== 'none') {
      currentCountry = countrySelect.value || 'CN';
    } else if (countryInput && countryInput.value) {
      currentCountry = countryInput.value;
    } else {
      currentCountry = this.config.billingCountry || 'CN';
    }

    const name = this.generateRandomName(currentCountry);
    const address = this.generateRandomAddress(currentCountry);

    // 填充所有输入框
    if (nameInput) nameInput.value = name;
    if (countrySelect && countrySelect.style.display !== 'none') {
      countrySelect.value = address.country || currentCountry;
    }
    if (countryInput) {
      countryInput.value = address.country || currentCountry;
    }
    if (provinceInput) provinceInput.value = address.province || '';
    if (cityInput) cityInput.value = address.city || '';
    if (districtInput) districtInput.value = address.district || '';
    if (postalCodeInput) postalCodeInput.value = address.postalCode || '';
    if (addressInput) addressInput.value = address.address || '';
    if (address2Input) address2Input.value = address.address2 || '';
  },

  /**
   * 保存页面视图配置（只保存虚拟卡配置和账号选择，不保存账单信息）
   */
  saveViewConfig() {
    // 保存账号选择
    const accountSelect = document.getElementById('autoBindAccountSelect');
    if (accountSelect && accountSelect.value) {
      this.config.selectedAccountId = accountSelect.value;
    }

    // 保存填写模式
    const manualRadio = document.querySelector('input[name="fillMode"][value="manual"]');
    const autoRadio = document.querySelector('input[name="fillMode"][value="auto"]');
    if (manualRadio && manualRadio.checked) {
      this.config.fillMode = 'manual';
    } else if (autoRadio && autoRadio.checked) {
      this.config.fillMode = 'auto';
    }

    // 保存账单模式
    const billingModeRandom = document.getElementById('billingModeRandom');
    const billingModeCustom = document.getElementById('billingModeCustom');
    if (billingModeRandom && billingModeRandom.checked) {
      this.config.billingMode = 'random';
    } else if (billingModeCustom && billingModeCustom.checked) {
      this.config.billingMode = 'custom';
    }

    // 保存卡片模式
    const binRadio = document.querySelector('input[name="autoBindCardMode"][value="bin"]');
    const fullRadio = document.querySelector('input[name="autoBindCardMode"][value="full"]');
    const batchRadio = document.querySelector('input[name="autoBindCardMode"][value="batch"]');
    const advancedRadio = document.querySelector('input[name="autoBindCardMode"][value="advanced"]');
    if (binRadio && binRadio.checked) {
      this.config.cardMode = 'bin';
    } else if (fullRadio && fullRadio.checked) {
      this.config.cardMode = 'full';
    } else if (batchRadio && batchRadio.checked) {
      this.config.cardMode = 'batch';
    } else if (advancedRadio && advancedRadio.checked) {
      this.config.cardMode = 'advanced';
    }

    // 保存虚拟卡配置
    this.config.cardBin = document.getElementById('autoBindCardBin')?.value || '55988803';
    this.config.cardNumber = document.getElementById('autoBindCardNumber')?.value || '';
    this.config.cardExpMonth = document.getElementById('autoBindExpMonth')?.value || '';
    this.config.cardExpYear = document.getElementById('autoBindExpYear')?.value || '';
    this.config.cardCvv = document.getElementById('autoBindCvv')?.value || '';

    // 保存批量导入的卡片文本
    const batchCardsTextarea = document.getElementById('autoBindBatchCards');
    if (batchCardsTextarea) {
      this.config.batchCardText = batchCardsTextarea.value || '';
    }

    // 保存账单信息（仅在 custom 模式下保存用户手动输入的）
    if (this.config.billingMode === 'custom') {
      this.config.billingName = document.getElementById('autoBindName')?.value || '';
      this.config.billingCountry = document.getElementById('autoBindCountry')?.value || 'CN';
      this.config.billingState = document.getElementById('autoBindProvince')?.value || '';
      this.config.billingCity = document.getElementById('autoBindCity')?.value || '';
      this.config.billingDistrict = document.getElementById('autoBindDistrict')?.value || '';
      this.config.billingAddress = document.getElementById('autoBindAddress')?.value || '';
      this.config.billingAddress2 = document.getElementById('autoBindAddress2')?.value || '';
      this.config.billingPostalCode = document.getElementById('autoBindPostalCode')?.value || '';
    } else {
      // random 模式下清空账单信息，不保存
      this.config.billingName = '';
      this.config.billingState = '';
      this.config.billingCity = '';
      this.config.billingDistrict = '';
      this.config.billingAddress = '';
      this.config.billingAddress2 = '';
      this.config.billingPostalCode = '';
    }

    this.saveConfig();

    if (typeof showCenterMessage === 'function') {
      showCenterMessage('配置已保存', 'success');
    }
  },

  /**
   * 加载配置到页面视图
   */
  loadViewConfig() {
    // 使用辅助方法获取账单相关元素，减少重复DOM查询
    const billingEls = this.getBillingElements();
    const { name: nameEl, country: countryEl, province: provinceEl, city: cityEl,
      district: districtEl, postalCode: postalCodeEl, address: addressEl,
      address2: address2El, countrySelect } = billingEls;

    // 卡片相关元素（不在辅助方法中，单独查询）
    const cardBinEl = document.getElementById('autoBindCardBin');
    const cardNumberEl = document.getElementById('autoBindCardNumber');
    const cardExpMonthEl = document.getElementById('autoBindExpMonth');
    const cardExpYearEl = document.getElementById('autoBindExpYear');
    const cardCvvEl = document.getElementById('autoBindCvv');
    const batchCardsTextarea = document.getElementById('autoBindBatchCards');

    // 加载虚拟卡配置
    if (cardBinEl) cardBinEl.value = this.config.cardBin || '55988803';
    if (cardNumberEl) cardNumberEl.value = this.config.cardNumber || '';
    if (cardExpMonthEl) cardExpMonthEl.value = this.config.cardExpMonth || '';
    if (cardExpYearEl) cardExpYearEl.value = this.config.cardExpYear || '';
    if (cardCvvEl) cardCvvEl.value = this.config.cardCvv || '';

    // 加载批量导入的卡片文本
    if (batchCardsTextarea && this.config.batchCardText) {
      batchCardsTextarea.value = this.config.batchCardText;
      // 如果有文本，自动解析一次以更新显示
      if (this.config.batchCardText.trim()) {
        // 延迟执行，确保 DOM 已更新
        setTimeout(() => {
          this.parseBatchCards();
        }, 100);
      }
    }

    // 恢复卡片模式视图（如果是 advanced 模式，需要先检查权限，避免在加载时弹出提示）
    if (this.config.cardMode) {
      // 如果是 advanced 模式，需要先检查权限
      if (this.config.cardMode === 'advanced') {
        // 异步检查权限，但不显示提示（静默检查）
        (async () => {
          try {
            const membershipResult = await window.ipcRenderer.invoke('get-membership-status');
            const membershipData = membershipResult.success ? membershipResult.data.membershipData : {};
            if (window.MembershipManager && !window.MembershipManager.isVipMember(membershipData)) {
              // 如果不是高级用户，静默切换回 bin 模式
              this.config.cardMode = 'bin';
              this.saveConfig();
              this.switchCardModeView('bin');
            } else {
              // 是高级用户，正常切换
              this.switchCardModeView('advanced');
            }
          } catch (error) {
            console.error('检查授权状态失败:', error);
            // 出错时也切换回 bin 模式
            this.config.cardMode = 'bin';
            this.saveConfig();
            this.switchCardModeView('bin');
          }
        })();
      } else {
        // 非 advanced 模式，直接切换
        this.switchCardModeView(this.config.cardMode);
      }
    }

    // 恢复账单模式（这会设置输入框的只读/可编辑状态，并可能触发随机生成）
    const savedBillingMode = this.config.billingMode || 'random';
    // countrySelect 已在方法开头通过 getBillingElements() 获取

    // 先加载保存的值（如果有），然后再切换模式（切换模式可能会触发随机生成）
    if (savedBillingMode === 'custom' && this.config.billingName) {
      // 自定义模式：先设置值，再切换模式（切换模式会设置可编辑状态）
      if (nameEl) nameEl.value = this.config.billingName || '';
      if (countryEl) countryEl.value = this.config.billingCountry || 'CN';
      if (provinceEl) provinceEl.value = this.config.billingState || '';
      if (cityEl) cityEl.value = this.config.billingCity || '';
      if (districtEl) districtEl.value = this.config.billingDistrict || '';
      if (postalCodeEl) postalCodeEl.value = this.config.billingPostalCode || '';
      if (addressEl) addressEl.value = this.config.billingAddress || '';
      if (address2El) address2El.value = this.config.billingAddress2 || '';
    } else if (savedBillingMode === 'random') {
      // 随机模式：设置国家下拉框的初始值（如果有保存的国家配置）
      const savedCountry = this.config.billingCountry || 'CN';
      if (countrySelect) {
        countrySelect.value = savedCountry;
      }
      // 同时更新文本输入框的值（用于显示）
      if (countryEl) countryEl.value = savedCountry;
    }

    // 切换模式（这会设置输入框的只读/可编辑状态）
    this.switchBillingMode(savedBillingMode);

    // 如果是随机模式，switchBillingMode 已经会调用 randomizeBillingView
    // 如果是自定义模式且没有保存的值，switchBillingMode 也会随机生成一次作为初始值

    // 恢复卡片模式（不触发保存，因为这是加载过程）
    const savedCardMode = this.config.cardMode || 'bin';
    document.getElementById('autoBindBinMode').style.display = savedCardMode === 'bin' ? 'block' : 'none';
    document.getElementById('autoBindFullMode').style.display = savedCardMode === 'full' ? 'block' : 'none';
    const batchModeEl = document.getElementById('autoBindBatchMode');
    if (batchModeEl) batchModeEl.style.display = savedCardMode === 'batch' ? 'block' : 'none';

    // 更新 radio 按钮选中状态
    const binRadio = document.querySelector('input[name="autoBindCardMode"][value="bin"]');
    const fullRadio = document.querySelector('input[name="autoBindCardMode"][value="full"]');
    const batchRadio = document.querySelector('input[name="autoBindCardMode"][value="batch"]');
    if (binRadio) binRadio.checked = savedCardMode === 'bin';
    if (fullRadio) fullRadio.checked = savedCardMode === 'full';
    if (batchRadio) batchRadio.checked = savedCardMode === 'batch';

    // 恢复填写模式（不触发保存，因为这是加载过程）
    const savedFillMode = this.config.fillMode || 'manual';
    const manualLabel = document.getElementById('manualModeLabel');
    const autoLabel = document.getElementById('autoModeLabel');
    const descEl = document.getElementById('fillModeDesc');
    const manualRadio = document.querySelector('input[name="fillMode"][value="manual"]');
    const autoRadio = document.querySelector('input[name="fillMode"][value="auto"]');

    if (manualLabel && autoLabel) {
      // 获取主题色
      const candyBlue = getComputedStyle(document.documentElement).getPropertyValue('--candy-blue') || '#B4D8E7';
      const glassBorder = getComputedStyle(document.documentElement).getPropertyValue('--glass-border') || 'rgba(255, 255, 255, 0.5)';

      if (savedFillMode === 'manual') {
        manualLabel.style.borderColor = candyBlue.trim();
        manualLabel.style.background = 'rgba(180, 216, 231, 0.15)';
        if (manualLabel.querySelector('i')) manualLabel.querySelector('i').style.color = candyBlue.trim();
        if (manualLabel.querySelector('span')) manualLabel.querySelector('span').style.color = candyBlue.trim();
        autoLabel.style.borderColor = glassBorder.trim();
        autoLabel.style.background = 'transparent';
        if (autoLabel.querySelector('i')) autoLabel.querySelector('i').style.color = '#64748b';
        if (autoLabel.querySelector('span')) autoLabel.querySelector('span').style.color = '#64748b';
        if (manualRadio) manualRadio.checked = true;
        if (autoRadio) autoRadio.checked = false;
      } else {
        autoLabel.style.borderColor = candyBlue.trim();
        autoLabel.style.background = 'rgba(180, 216, 231, 0.15)';
        if (autoLabel.querySelector('i')) autoLabel.querySelector('i').style.color = candyBlue.trim();
        if (autoLabel.querySelector('span')) autoLabel.querySelector('span').style.color = candyBlue.trim();
        manualLabel.style.borderColor = glassBorder.trim();
        manualLabel.style.background = 'transparent';
        if (manualLabel.querySelector('i')) manualLabel.querySelector('i').style.color = '#64748b';
        if (manualLabel.querySelector('span')) manualLabel.querySelector('span').style.color = '#64748b';
        if (manualRadio) manualRadio.checked = false;
        if (autoRadio) autoRadio.checked = true;
      }
    }

    if (descEl) {
      if (savedFillMode === 'manual') {
        descEl.innerHTML = '<i data-lucide="info" style="width: 12px; height: 12px; display: inline-block; vertical-align: middle; margin-right: 4px;"></i>手动模式：打开浏览器后显示卡片信息，您需要手动复制填写';
      } else {
        descEl.innerHTML = '<i data-lucide="info" style="width: 12px; height: 12px; display: inline-block; vertical-align: middle; margin-right: 4px;"></i>自动模式：自动打开浏览器并填写卡片信息（需要安装 Chrome 浏览器）';
      }
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }
  },

  /**
   * 更新状态显示（页面视图）
   */
  updateStatusView(message, type = 'info') {
    const statusEl = document.getElementById('autoBindStatus');
    const textEl = document.getElementById('autoBindStatusText');
    const spinnerEl = document.getElementById('autoBindSpinner');

    if (!statusEl) return;

    statusEl.style.display = 'block';
    textEl.textContent = message;

    if (type === 'success') {
      statusEl.style.background = '#f0fdf4';
      spinnerEl.style.display = 'none';
    } else if (type === 'error') {
      statusEl.style.background = '#fef2f2';
      spinnerEl.style.display = 'none';
    } else {
      statusEl.style.background = '#f0f9ff';
      spinnerEl.style.display = 'block';
    }

    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }
  },

  /**
   * 从页面视图开始绑卡
   */
  async startFromView() {
    // 每日使用限制已移除 - 高级用户无限制

    // 获取选中的账号（增加空值和边界检查）
    const accountSelect = document.getElementById('autoBindAccountSelect');
    const selectedOption = accountSelect?.options?.length > 0 && accountSelect.selectedIndex >= 0
      ? accountSelect.options[accountSelect.selectedIndex]
      : null;

    if (!selectedOption || !selectedOption.value) {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('请先选择账号', 'warning');
      }
      return;
    }

    const email = selectedOption.getAttribute('data-email');
    const password = selectedOption.getAttribute('data-password');
    const accountId = selectedOption.value;

    // 增加使用次数并更新显示
    await this.incrementUsage();
    this.updateUsageDisplay();

    // 保存配置（包括账号选择和账单模式）
    this.config.selectedAccountId = accountId;
    // 保存账单模式
    const billingModeRandom = document.getElementById('billingModeRandom');
    const billingModeCustom = document.getElementById('billingModeCustom');
    if (billingModeRandom && billingModeRandom.checked) {
      this.config.billingMode = 'random';
    } else if (billingModeCustom && billingModeCustom.checked) {
      this.config.billingMode = 'custom';
    }

    // 保存国家选择（两种模式都需要保存）
    const countrySelect = document.getElementById('autoBindCountrySelect');
    const countryInput = document.getElementById('autoBindCountry');
    if (countrySelect && countrySelect.style.display !== 'none') {
      // 随机模式：从下拉框读取
      this.config.billingCountry = countrySelect.value || 'CN';
    } else if (countryInput) {
      // 自定义模式：从输入框读取
      this.config.billingCountry = countryInput.value || 'CN';
    }

    // 如果是自定义模式，保存账单信息（从输入框读取）
    if (this.config.billingMode === 'custom') {
      this.config.billingName = document.getElementById('autoBindName')?.value || '';
      this.config.billingState = document.getElementById('autoBindProvince')?.value || '';
      this.config.billingCity = document.getElementById('autoBindCity')?.value || '';
      this.config.billingDistrict = document.getElementById('autoBindDistrict')?.value || '';
      this.config.billingAddress = document.getElementById('autoBindAddress')?.value || '';
      this.config.billingAddress2 = document.getElementById('autoBindAddress2')?.value || '';
      this.config.billingPostalCode = document.getElementById('autoBindPostalCode')?.value || '';
    }
    this.saveConfig();

    // 根据账单模式获取账单信息（确保使用最新的用户选择）
    let billingInfo;
    if (this.config.billingMode === 'custom') {
      // 自定义模式：直接从输入框读取用户输入的值
      const nameValue = document.getElementById('autoBindName')?.value || '';
      if (!nameValue || !nameValue.trim()) {
        if (typeof showCenterMessage === 'function') {
          showCenterMessage('请填写持卡人姓名', 'warning');
        }
        return;
      }
      billingInfo = {
        name: nameValue.trim(),
        country: document.getElementById('autoBindCountry')?.value || 'CN',
        state: document.getElementById('autoBindProvince')?.value || '',
        city: document.getElementById('autoBindCity')?.value || '',
        district: document.getElementById('autoBindDistrict')?.value || '',
        address: document.getElementById('autoBindAddress')?.value || '',
        address2: document.getElementById('autoBindAddress2')?.value || '',
        postalCode: document.getElementById('autoBindPostalCode')?.value || ''
      };
      console.log('[绑卡] 使用自定义账单信息:', billingInfo);
    } else {
      // 随机模式：实时生成账单信息，使用用户选择的国家
      // 优先从下拉框读取国家（随机模式），否则从输入框读取，最后使用配置值
      let currentCountry = 'CN';
      if (countrySelect && countrySelect.style.display !== 'none') {
        currentCountry = countrySelect.value || this.config.billingCountry || 'CN';
      } else if (countryInput && countryInput.value) {
        currentCountry = countryInput.value;
      } else {
        currentCountry = this.config.billingCountry || 'CN';
      }
      console.log('[绑卡] 随机模式，使用国家:', currentCountry);
      const randomName = this.generateRandomName(currentCountry);
      const randomAddress = this.generateRandomAddress(currentCountry);
      billingInfo = {
        name: randomName,
        country: randomAddress.country || currentCountry,
        state: randomAddress.province || '',
        city: randomAddress.city,
        district: randomAddress.district || '',
        address: randomAddress.address,
        address2: randomAddress.address2 || '',
        postalCode: randomAddress.postalCode
      };
      console.log('[绑卡] 生成的随机账单信息:', billingInfo);
    }

    // 禁用按钮
    const btn = document.getElementById('startAutoBindBtn');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader-2" style="width: 16px; height: 16px; animation: spin 1s linear infinite;"></i> 处理中...';
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    try {
      // 1. 先准备卡片信息
      this.updateStatusView('正在准备卡片信息...');
      let cardInfo;
      if (this.config.cardMode === 'bin') {
        cardInfo = this.generateCardInfo();
      } else if (this.config.cardMode === 'advanced') {
        // 高级模式：自动获取 BIN
        this.updateStatusView('正在获取高级支付卡...');
        let serverBin = '527505'; // 默认回退 BIN
        try {
          const apiUrl = window.ConfigManager.getApiUrl();
          console.log('[绑卡] 正在从服务器获取卡头:', `${apiUrl}/api/card`);
          const response = await axios.get(`${apiUrl}/api/card`);

          if (response.data && response.data.code === 0 && response.data.data && response.data.data.bin) {
            serverBin = response.data.data.bin;
            console.log('[绑卡] 获取高级 BIN 成功:', serverBin);
          } else {
            console.warn('[绑卡] 服务器返回格式不正确:', response.data);
          }
        } catch (e) {
          console.error('[绑卡] 获取高级 BIN 失败:', e.message);
        }

        if (typeof window.CardGenerator !== 'undefined') {
          // 使用 TEMPLATE 模式生成卡片（固定 2031/11-12，纯随机 CVV）
          const generated = window.CardGenerator.generateFullCard(serverBin, window.CardGenerator.GenerationMode.TEMPLATE);
          cardInfo = {
            cardNumber: generated.cardNumber,
            month: generated.expiryDate.split('/')[0],
            year: '20' + generated.expiryDate.split('/')[1],
            cvv: generated.cvv
          };
          console.log('[绑卡] 使用高级模式生成卡片:', cardInfo);
        } else {
          throw new Error('CardGenerator 模块未加载');
        }
      } else if (this.config.cardMode === 'batch') {
        // 批量模式：使用批量导入的卡片
        const batchCard = this.getNextBatchCard();
        if (!batchCard) {
          this.updateStatusView('批量卡片列表为空，请先导入卡片', 'error');
          this.setBindButtonLoading('startAutoBindBtn', false);
          return;
        }
        cardInfo = batchCard;
      } else {
        // full 模式：直接从 DOM 读取用户输入的完整卡信息，确保获取最新值
        const cardNumberEl = document.getElementById('autoBindCardNumber');
        const cardExpMonthEl = document.getElementById('autoBindExpMonth');
        const cardExpYearEl = document.getElementById('autoBindExpYear');
        const cardCvvEl = document.getElementById('autoBindCvv');

        // 从 DOM 读取最新输入值（优先），如果 DOM 元素不存在则使用 config 中的值
        const fullCardNumber = cardNumberEl?.value || this.config.cardNumber || '';
        const fullMonth = cardExpMonthEl?.value || this.config.cardExpMonth || '';
        const fullYear = cardExpYearEl?.value || this.config.cardExpYear || '';
        const fullCvv = cardCvvEl?.value || this.config.cardCvv || '';

        // 验证卡片信息是否完整
        if (!fullCardNumber || !fullMonth || !fullYear || !fullCvv) {
          this.updateStatusView('请填写完整的卡片信息（卡号、有效期、CVV）', 'error');
          this.setBindButtonLoading('startAutoBindBtn', false);
          return;
        }

        cardInfo = {
          cardNumber: fullCardNumber,
          month: fullMonth,
          year: fullYear,
          cvv: fullCvv
        };

        console.log('[绑卡] 使用完整卡信息模式:', { cardNumber: fullCardNumber.substring(0, 6) + '******', month: fullMonth, year: fullYear, cvv: '***' });
      }

      // 记录绑卡前的账号状态（用于后续检测）
      const accountResult = await window.ipcRenderer.invoke('get-accounts');
      if (accountResult.success && accountResult.accounts) {
        const account = accountResult.accounts.find(acc => acc.email === email);
        if (account) {
          this.bindingStatus.accountId = account.id;
          this.bindingStatus.email = email;
          this.bindingStatus.originalType = (account.type || '').toLowerCase().trim() || 'free';
          this.bindingStatus.isBinding = true;
          console.log(`[绑卡监控] 开始监控账号 ${email}，原始类型: ${this.bindingStatus.originalType}`);
        }
      }

      // 2. 人机验证 - 使用内嵌验证弹窗
      let token = null;
      try {
        console.log('[startFromView] 调用 TurnstileService.getToken...');
        const tokenResult = await TurnstileService.getToken();
        console.log('[startFromView] Turnstile result:', tokenResult);

        if (tokenResult.success && tokenResult.token) {
          token = tokenResult.token;
          console.log('[绑卡] Turnstile 验证成功, Token长度:', token.length);
        } else {
          console.error('[startFromView] Turnstile 验证失败或Token为空:', tokenResult);
          throw new Error(tokenResult.error || '验证失败');
        }
      } catch (e) {
        console.error('[startFromView] Turnstile 异常:', e);
        this.updateStatusView('验证取消或失败: ' + e.message, 'error');
        this.bindingStatus.isBinding = false;
        this.setBindButtonLoading('startAutoBindBtn', false);
        return;
      }

      // 3. 根据填写模式区分处理
      if (this.config.fillMode === 'auto') {
        // ========== 自动填写模式 ==========
        this.updateStatusView('正在获取支付链接...');

        const linkResult = await window.ipcRenderer.invoke('get-payment-link', {
          email,
          password,
          turnstileToken: token
        });

        if (linkResult.success && linkResult.paymentLink) {
          this.updateStatusView('正在自动填写表单...');

          // 调用auto-fill-payment自动填写表单
          const fillResult = await window.ipcRenderer.invoke('auto-fill-payment', {
            paymentLink: linkResult.paymentLink,
            card: cardInfo,
            billing: billingInfo
          });

          if (fillResult.success) {
            this.updateStatusView('表单已自动填写，请在浏览器中确认提交', 'success');
            this.showCardInfoToast(cardInfo, billingInfo);
            // 启动定时检测账号状态变化（每6秒检测一次，最多检测60次约6分钟）
            this.startBindStatusPolling();
          } else {
            // 自动填写失败，降级显示卡片信息
            this.updateStatusView(`自动填写失败: ${fillResult.error}，请手动填写`, 'warning');
            this.showCardInfoToast(cardInfo, billingInfo);
          }
        } else {
          this.updateStatusView(linkResult.error || '获取支付链接失败', 'error');
          this.bindingStatus.isBinding = false;
        }

      } else {
        // ========== 手动填写模式 ==========
        this.updateStatusView('正在打开浏览器...');

        const linkResult = await window.ipcRenderer.invoke('get-payment-link', {
          email,
          password,
          turnstileToken: token
        });

        if (linkResult.success) {
          if (linkResult.paymentLink) {
            this.updateStatusView('支付页面已打开，请手动填写以下信息', 'success');
            this.showCardInfoToast(cardInfo, billingInfo);
          } else if (linkResult.needManualVerify) {
            this.updateStatusView('请在浏览器中完成验证码后手动填写卡片信息', 'success');
            this.showCardInfoToast(cardInfo, billingInfo);
          }
        } else {
          this.updateStatusView(linkResult.error || '绑卡失败', 'error');
          this.bindingStatus.isBinding = false;
        }
      }

    } catch (error) {
      this.updateStatusView('绑卡失败: ' + error.message, 'error');
    } finally {
      this.setBindButtonLoading('startAutoBindBtn', false);
    }
  },

  /**
   * 更新使用次数显示
   */
  updateUsageDisplay() {
    const usageEl = document.getElementById('autoBindUsageCount');
    if (usageEl) {
      usageEl.textContent = this.getTodayUsage();
    }
  },

  /**
   * 检测批量绑卡状态
   * @param {Array} processedAccounts - 已处理的账号列表，包含 {id, email, originalType}
   * @returns {Object} 检测结果 {successCount, failCount, failedAccounts}
   */
  async checkBatchBindStatus(processedAccounts) {
    const results = {
      successCount: 0,
      failCount: 0,
      failedAccounts: []
    };

    if (!processedAccounts || processedAccounts.length === 0) {
      return results;
    }

    // 获取最新的账号列表
    const accountResult = await window.ipcRenderer.invoke('get-accounts');
    if (!accountResult.success || !accountResult.accounts) {
      console.error('[批量绑卡检测] 获取账号列表失败');
      return results;
    }

    // 检查 AccountQuery 模块是否可用
    if (typeof window.AccountQuery === 'undefined' || !window.AccountQuery.queryAccount) {
      console.error('[批量绑卡检测] AccountQuery 模块未加载');
      return results;
    }

    // 逐个检测账号状态
    for (const accountInfo of processedAccounts) {
      try {
        // 只检测那些成功获取支付链接并打开浏览器的账号（即使自动填写失败，用户也可能手动完成）
        // 如果账号在获取支付链接阶段就失败了（没有打开浏览器），则跳过检测
        if (!accountInfo.browserOpened) {
          // 浏览器未打开，跳过检测
          continue;
        }

        // 查找账号
        const account = accountResult.accounts.find(acc =>
          acc.id === accountInfo.id || acc.email === accountInfo.email
        );

        if (!account) {
          console.warn(`[批量绑卡检测] 账号 ${accountInfo.email} 不存在，可能已被删除`);
          results.failCount++;
          results.failedAccounts.push(accountInfo);
          continue;
        }

        // 检查账号是否有refreshToken（需要Token才能查询状态）
        if (!account.refreshToken && !account.idToken) {
          console.warn(`[批量绑卡检测] 账号 ${accountInfo.email} 缺少Token，无法查询状态`);
          results.failCount++;
          results.failedAccounts.push(accountInfo);
          continue;
        }

        // 查询账号当前状态
        const queryResult = await window.AccountQuery.queryAccount(account);

        if (queryResult.success) {
          const currentType = (queryResult.planName || account.type || '').toLowerCase().trim() || 'free';
          const originalType = accountInfo.originalType;

          // 判断是否从Free变为Pro（或其他付费类型）
          const isFreeBefore = originalType === 'free' || !originalType || originalType === '-';
          const isProNow = currentType.includes('pro') ||
            currentType.includes('enterprise') ||
            currentType.includes('team') ||
            currentType.includes('trial');

          if (isFreeBefore && isProNow) {
            // 绑卡成功
            console.log(`[批量绑卡检测] ✅ ${accountInfo.email} - 绑卡成功！类型已从 ${originalType} 变为 ${currentType}`);
            results.successCount++;

            // 更新使用计数
            if (window.UsageTracker) {
              try {
                await window.UsageTracker.incrementBindCardCount(1);
              } catch (error) {
                console.error('更新绑卡计数失败:', error);
              }
            }

            // 更新账号信息到 JSON 文件
            const updateData = {
              id: account.id,
              type: queryResult.planName || account.type || '-',
              credits: queryResult.totalCredits || 0,
              usedCredits: queryResult.usedCredits || 0,
              totalCredits: queryResult.totalCredits || 0,
              usage: queryResult.usagePercentage || 0,
              queryUpdatedAt: new Date().toISOString()
            };

            if (queryResult.expiresAt) {
              updateData.expiresAt = queryResult.expiresAt;
            }

            if (queryResult.newTokenData) {
              updateData.idToken = queryResult.newTokenData.idToken;
              updateData.idTokenExpiresAt = queryResult.newTokenData.idTokenExpiresAt;
              updateData.refreshToken = queryResult.newTokenData.refreshToken;
            }

            await window.ipcRenderer.invoke('update-account', updateData);
          } else {
            // 绑卡可能失败
            console.log(`[批量绑卡检测] ⚠️ ${accountInfo.email} - 绑卡可能失败，类型未变化（${originalType} → ${currentType}）`);
            results.failCount++;
            results.failedAccounts.push(accountInfo);
          }
        } else {
          // 查询失败
          console.error(`[批量绑卡检测] 查询账号 ${accountInfo.email} 状态失败: ${queryResult.error}`);
          results.failCount++;
          results.failedAccounts.push(accountInfo);
        }

        // 避免请求过快
        await new Promise(resolve => setTimeout(resolve, 500));

      } catch (error) {
        console.error(`[批量绑卡检测] 检测账号 ${accountInfo.email} 时发生错误:`, error);
        results.failCount++;
        results.failedAccounts.push(accountInfo);
      }
    }

    return results;
  },

  // 绑卡状态轮询定时器
  _bindStatusPollingTimer: null,
  _bindStatusPollingCount: 0,

  /**
   * 启动绑卡状态轮询检测
   * 每6秒检测一次账号类型是否从Free变为Pro，最多检测60次（约6分钟）
   */
  startBindStatusPolling() {
    // 清除已有的定时器
    this.stopBindStatusPolling();

    // 检测条件：必须正在绑卡
    if (!this.bindingStatus.isBinding || !this.bindingStatus.email) {
      console.log('[绑卡轮询] 未找到绑卡状态信息，跳过轮询');
      return;
    }

    this._bindStatusPollingCount = 0;
    const maxPollingCount = 6; // 最多检测6次（约6分钟）
    const pollingInterval = 6000; // 每6秒检测一次

    console.log(`[绑卡轮询] 启动定时检测账号 ${this.bindingStatus.email}，每${pollingInterval / 1000}秒检测一次`);
    this.updateStatusView('正在监控绑卡状态...', 'info');

    this._bindStatusPollingTimer = setInterval(async () => {
      this._bindStatusPollingCount++;
      console.log(`[绑卡轮询] 第 ${this._bindStatusPollingCount}/${maxPollingCount} 次检测...`);

      // 超过最大检测次数，停止轮询
      if (this._bindStatusPollingCount >= maxPollingCount) {
        console.log('[绑卡轮询] 达到最大检测次数，停止轮询');
        this.stopBindStatusPolling();
        this.updateStatusView('检测超时，请手动刷新账号列表查看', 'warning');
        this.bindingStatus.isBinding = false;
        return;
      }

      // 执行一次状态检测
      const result = await this.pollCheckBindStatus();
      if (result === 'success') {
        // 绑卡成功，停止轮询
        console.log('[绑卡轮询] 检测到绑卡成功，停止轮询');
        this.stopBindStatusPolling();
      } else if (result === 'error') {
        // 检测出错，继续轮询（可能是API暂时不可用）
        console.log('[绑卡轮询] 检测出错，继续轮询');
      }
      // result === 'pending' 表示还未完成绑卡，继续轮询
    }, pollingInterval);
  },

  /**
   * 停止绑卡状态轮询
   */
  stopBindStatusPolling() {
    if (this._bindStatusPollingTimer) {
      clearInterval(this._bindStatusPollingTimer);
      this._bindStatusPollingTimer = null;
      console.log('[绑卡轮询] 已停止轮询');
    }
  },

  /**
   * 单次检测绑卡状态（供轮询调用）
   * @returns {'success' | 'pending' | 'error'} 检测结果
   */
  async pollCheckBindStatus() {
    try {
      const email = this.bindingStatus.email;
      const originalType = this.bindingStatus.originalType;

      // 获取账号列表
      const accountResult = await window.ipcRenderer.invoke('get-accounts');
      if (!accountResult.success || !accountResult.accounts) {
        console.error('[绑卡轮询] 获取账号列表失败');
        return 'error';
      }

      // 查找当前账号
      const account = accountResult.accounts.find(acc =>
        acc.id === this.bindingStatus.accountId || acc.email === email
      );
      if (!account) {
        console.warn(`[绑卡轮询] 账号 ${email} 不存在`);
        return 'error';
      }

      // 检查账号是否有Token可用于查询
      if (!account.refreshToken && !account.idToken) {
        console.warn(`[绑卡轮询] 账号 ${email} 缺少Token，无法查询`);
        return 'error';
      }

      // 检查 AccountQuery 模块
      if (typeof window.AccountQuery === 'undefined' || !window.AccountQuery.queryAccount) {
        console.error('[绑卡轮询] AccountQuery 模块未加载');
        return 'error';
      }

      // 查询账号当前状态
      const queryResult = await window.AccountQuery.queryAccount(account);
      if (!queryResult.success) {
        console.error(`[绑卡轮询] 查询失败: ${queryResult.error}`);
        return 'error';
      }

      const currentType = (queryResult.planName || account.type || '').toLowerCase().trim() || 'free';
      console.log(`[绑卡轮询] 账号类型：原始=${originalType}, 当前=${currentType}`);

      // 判断是否从Free变为Pro
      const isFreeBefore = originalType === 'free' || !originalType || originalType === '-';
      const isProNow = currentType.includes('pro') ||
        currentType.includes('enterprise') ||
        currentType.includes('team') ||
        currentType.includes('trial');

      if (isFreeBefore && isProNow) {
        // 绑卡成功！
        console.log(`[绑卡轮询] ✅ 绑卡成功！类型从 ${originalType} 变为 ${currentType}`);

        // 更新状态显示
        this.updateStatusView(`✓ 绑卡成功！账号已升级为 ${queryResult.planName || currentType}`, 'success');

        // 更新使用计数
        if (window.UsageTracker) {
          try {
            await window.UsageTracker.incrementBindCardCount(1);
          } catch (error) {
            console.error('更新绑卡计数失败:', error);
          }
        }

        // 更新账号信息到 JSON 文件
        const updateData = {
          id: account.id,
          type: queryResult.planName || account.type || '-',
          credits: queryResult.totalCredits || 0,
          usedCredits: queryResult.usedCredits || 0,
          totalCredits: queryResult.totalCredits || 0,
          usage: queryResult.usagePercentage || 0,
          queryUpdatedAt: new Date().toISOString()
        };

        if (queryResult.expiresAt) {
          updateData.expiresAt = queryResult.expiresAt;
        }

        if (queryResult.newTokenData) {
          updateData.idToken = queryResult.newTokenData.idToken;
          updateData.idTokenExpiresAt = queryResult.newTokenData.idTokenExpiresAt;
          updateData.refreshToken = queryResult.newTokenData.refreshToken;
        }

        await window.ipcRenderer.invoke('update-account', updateData);

        // 刷新账号列表
        if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
          await AccountManager.loadAccounts();
        }

        // 显示成功提示
        if (typeof showCustomAlert === 'function') {
          showCustomAlert(`绑卡成功！\n\n账号 ${email} 已成功绑定，类型已更新为 ${queryResult.planName || currentType}`, 'success');
        } else if (typeof showCenterMessage === 'function') {
          showCenterMessage(`绑卡成功！账号类型已更新为 ${queryResult.planName || currentType}`, 'success');
        }

        // 清除绑卡状态
        this.bindingStatus.isBinding = false;
        return 'success';

      } else {
        // 还未完成绑卡，更新状态显示
        this.updateStatusView(`正在监控绑卡状态... (${this._bindStatusPollingCount}/60)`, 'info');
        return 'pending';
      }

    } catch (error) {
      console.error('[绑卡轮询] 检测异常:', error);
      return 'error';
    }
  },

  /**
   * 检测绑卡状态（仅在弹窗关闭时检测一次）
   */
  async checkBindCardStatus() {
    if (!this.bindingStatus.isBinding || !this.bindingStatus.accountId) {
      return;
    }

    try {
      console.log(`[绑卡检测] 开始检测账号 ${this.bindingStatus.email} 的绑卡状态...`);

      // 获取账号列表
      const accountResult = await window.ipcRenderer.invoke('get-accounts');
      if (!accountResult.success || !accountResult.accounts) {
        console.error('[绑卡检测] 获取账号列表失败');
        this.bindingStatus.isBinding = false;
        return;
      }

      // 查找当前账号
      const account = accountResult.accounts.find(acc => acc.id === this.bindingStatus.accountId || acc.email === this.bindingStatus.email);
      if (!account) {
        console.warn(`[绑卡检测] 账号 ${this.bindingStatus.email} 不存在，可能已被删除`);
        this.bindingStatus.isBinding = false;
        return;
      }

      // 检查账号是否有refreshToken（需要Token才能查询状态）
      if (!account.refreshToken && !account.idToken) {
        console.warn(`[绑卡检测] 账号 ${this.bindingStatus.email} 缺少Token，无法查询状态`);
        this.bindingStatus.isBinding = false;
        return;
      }

      // 查询账号当前状态
      if (typeof window.AccountQuery !== 'undefined' && window.AccountQuery.queryAccount) {
        const queryResult = await window.AccountQuery.queryAccount(account);

        if (queryResult.success) {
          const currentType = (queryResult.planName || account.type || '').toLowerCase().trim() || 'free';
          const originalType = this.bindingStatus.originalType;

          console.log(`[绑卡检测] 账号 ${this.bindingStatus.email} - 原始类型: ${originalType}, 当前类型: ${currentType}`);

          // 判断是否从Free变为Pro（或其他付费类型）
          const isFreeBefore = originalType === 'free' || !originalType || originalType === '-';
          const isProNow = currentType.includes('pro') || currentType.includes('enterprise') || currentType.includes('team') || currentType.includes('trial');

          if (isFreeBefore && isProNow) {
            // 绑卡成功！刷新账号列表
            console.log(`[绑卡检测] ✅ 绑卡成功！账号类型已从 ${originalType} 变为 ${currentType}`);

            // 更新使用计数
            if (window.UsageTracker) {
              try {
                await window.UsageTracker.incrementBindCardCount(1);
              } catch (error) {
                console.error('更新绑卡计数失败:', error);
              }
            }

            // 刷新账号列表
            if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
              await AccountManager.loadAccounts();
            }

            // 显示成功提示
            if (typeof showCustomAlert === 'function') {
              showCustomAlert(`绑卡成功！\n\n账号 ${this.bindingStatus.email} 已成功绑定，类型已更新为 ${queryResult.planName || currentType}`, 'success');
            } else if (typeof showCenterMessage === 'function') {
              showCenterMessage(`绑卡成功！账号类型已更新为 ${queryResult.planName || currentType}`, 'success');
            }

            // 清除绑卡状态
            this.bindingStatus.isBinding = false;
          } else {
            // 绑卡可能失败
            console.log(`[绑卡检测] ⚠️ 绑卡可能失败，账号类型未变化（${originalType} → ${currentType}）`);

            // 显示toast提示（列出可能失败的账号）
            if (typeof showToast === 'function') {
              showToast(`绑卡可能失败 ⚠️\n账号：${this.bindingStatus.email}`, 'warning', 5000);
            } else if (typeof showCenterMessage === 'function') {
              showCenterMessage(`绑卡可能失败 ⚠️\n账号：${this.bindingStatus.email}`, 'warning');
            }

            // 清除绑卡状态
            this.bindingStatus.isBinding = false;
          }
        } else {
          // 查询失败
          console.error(`[绑卡检测] 查询账号状态失败: ${queryResult.error}`);
          this.bindingStatus.isBinding = false;
        }
      } else {
        console.error('[绑卡检测] AccountQuery 模块未加载');
        this.bindingStatus.isBinding = false;
      }
    } catch (error) {
      console.error('[绑卡检测] 检测绑卡状态时发生错误:', error);
      this.bindingStatus.isBinding = false;
    }
  },

  /**
   * 页面切换时初始化
   */
  async onViewSwitch() {
    // 清理可能存在的定时器，防止内存泄漏
    this.hideLimitModal();

    // 先从配置文件加载使用次数
    await this.loadUsageFromConfig();

    // 更新使用次数显示
    this.updateUsageDisplay();

    // 每日使用限制已移除 - 高级用户无限制

    // 先从配置文件加载
    await this.loadConfig();
    // 再加载到视图
    this.loadViewConfig();
    this.refreshAccountList();

    // 防止重复绑定事件监听器（避免内存泄漏）
    if (this._viewEventsBound) {
      return;
    }
    this._viewEventsBound = true;

    // 为账号选择下拉框添加自动保存功能
    const accountSelect = document.getElementById('autoBindAccountSelect');
    if (accountSelect) {
      // 确保样式被应用
      this.applyAccountSelectStyles();

      accountSelect.addEventListener('change', () => {
        if (accountSelect.value) {
          this.config.selectedAccountId = accountSelect.value;
          this.saveConfig();
          console.log('[自动绑卡] 账号选择已自动保存:', accountSelect.value);
        }
      });
    }

    // 为卡号段输入框添加自动保存功能（实时保存，使用防抖）
    const cardBinInput = document.getElementById('autoBindCardBin');
    if (cardBinInput) {
      let binSaveTimer = null;
      cardBinInput.addEventListener('input', () => {
        clearTimeout(binSaveTimer);
        binSaveTimer = setTimeout(() => {
          if (cardBinInput.value !== this.config.cardBin) {
            this.config.cardBin = cardBinInput.value || '55988803';
            this.saveConfig();
            console.log('[自动绑卡] 卡号段已自动保存');
          }
        }, this.constants.DEBOUNCE_DELAY); // 使用常量配置的防抖延迟
      });
    }

    // 为完整卡信息输入框添加自动保存功能（实时保存，使用防抖）
    const cardNumberInput = document.getElementById('autoBindCardNumber');
    const cardExpMonthInput = document.getElementById('autoBindExpMonth');
    const cardExpYearInput = document.getElementById('autoBindExpYear');
    const cardCvvInput = document.getElementById('autoBindCvv');

    // 防抖定时器
    let cardSaveTimer = null;
    const autoSaveCardInfo = () => {
      clearTimeout(cardSaveTimer);
      cardSaveTimer = setTimeout(() => {
        this.config.cardNumber = cardNumberInput?.value || '';
        this.config.cardExpMonth = cardExpMonthInput?.value || '';
        this.config.cardExpYear = cardExpYearInput?.value || '';
        this.config.cardCvv = cardCvvInput?.value || '';
        this.saveConfig();
        console.log('[自动绑卡] 卡片信息已自动保存');
      }, this.constants.DEBOUNCE_DELAY); // 使用常量配置的防抖延迟
    };

    if (cardNumberInput) {
      cardNumberInput.addEventListener('input', autoSaveCardInfo);
    }
    if (cardExpMonthInput) {
      cardExpMonthInput.addEventListener('input', autoSaveCardInfo);
    }
    if (cardExpYearInput) {
      cardExpYearInput.addEventListener('input', autoSaveCardInfo);
    }
    if (cardCvvInput) {
      cardCvvInput.addEventListener('input', autoSaveCardInfo);
    }

    // 为批量卡片 textarea 添加自动保存功能（实时保存，使用防抖）
    const batchCardsTextarea = document.getElementById('autoBindBatchCards');
    if (batchCardsTextarea) {
      // 移除旧的事件监听器（如果存在）
      const newTextarea = batchCardsTextarea.cloneNode(true);
      batchCardsTextarea.parentNode.replaceChild(newTextarea, batchCardsTextarea);

      // 添加输入时自动保存（使用防抖）
      let batchSaveTimer = null;
      newTextarea.addEventListener('input', () => {
        clearTimeout(batchSaveTimer);
        batchSaveTimer = setTimeout(() => {
          if (newTextarea.value !== this.config.batchCardText) {
            this.config.batchCardText = newTextarea.value || '';
            this.saveConfig();
            console.log('[自动绑卡] 批量卡片文本已自动保存');
          }
        }, this.constants.DEBOUNCE_DELAY); // 使用常量配置的防抖延迟
      });
    }

    // 为卡片模式 radio 按钮添加自动保存功能
    const cardModeRadios = document.querySelectorAll('input[name="autoBindCardMode"]');
    cardModeRadios.forEach(radio => {
      radio.addEventListener('change', () => {
        if (radio.checked) {
          this.switchCardModeView(radio.value);
          console.log('[自动绑卡] 卡片模式已自动保存:', radio.value);
        }
      });
    });

    // 监听自动填写日志
    if (window.ipcRenderer) {
      window.ipcRenderer.on('auto-fill-log', (event, message) => {
        this.addAutoFillLog(message);
      });
    }
  },

  /**
   * 显示自动填写日志弹窗
   */
  showAutoFillLogModal() {
    // 移除已存在的弹窗
    const existing = document.getElementById('autoFillLogModal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'autoFillLogModal';
    modal.className = 'modal-overlay active';
    modal.style.zIndex = '10002';
    modal.innerHTML = `
      <div class="modal-dialog modern-modal" style="max-width: 450px;" onclick="event.stopPropagation()">
        <div class="modern-modal-header" style="padding: 14px 16px;">
          <div class="modal-title-row">
            <i data-lucide="terminal" style="width: 16px; height: 16px; color: #007aff;"></i>
            <h3 style="margin: 0; font-size: 14px; font-weight: 600;">自动填写日志</h3>
          </div>
          <button class="modal-close-btn" onclick="document.getElementById('autoFillLogModal').remove()" style="width: 24px; height: 24px;">
            <i data-lucide="x" style="width: 14px; height: 14px;"></i>
          </button>
        </div>
        <div class="modern-modal-body" style="padding: 12px;">
          <div id="autoFillLogContent" style="max-height: 300px; overflow-y: auto; background: #18181b; border-radius: 6px; padding: 10px; font-family: 'SF Mono', Monaco, monospace; font-size: 11px; color: #a1a1aa; line-height: 1.6;">
            <div style="color: #86868b;">正在启动...</div>
          </div>
        </div>
        <div class="modern-modal-footer" style="padding: 12px 16px;">
          <button class="btn btn-secondary" onclick="document.getElementById('autoFillLogModal').remove()" style="font-size: 12px; padding: 6px 16px;">关闭</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    if (typeof lucide !== 'undefined') lucide.createIcons();
  },

  /**
   * 添加自动填写日志
   */
  addAutoFillLog(message, type = 'info') {
    const container = document.getElementById('autoFillLogContent');
    if (!container) return;

    const colors = {
      info: '#a1a1aa',
      success: '#22c55e',
      error: '#ef4444',
      warning: '#f59e0b'
    };

    const div = document.createElement('div');
    div.style.color = colors[type] || colors.info;
    div.textContent = message;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
  },

  /**
   * 显示批量绑卡配置弹窗
   */
  async showBatchBindConfigModal() {
    // 每日使用限制已移除 - 高级用户无限制

    // 先保存当前页面配置
    this.saveViewConfig();

    // 获取可用账号数量
    const result = await window.ipcRenderer.invoke('get-accounts');
    const allAccounts = result.success ? result.accounts : [];
    const freeAccounts = allAccounts.filter(acc => {
      const accountType = (acc.type || '').toLowerCase().trim();
      return !accountType || accountType === 'free';
    });

    if (freeAccounts.length === 0) {
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('没有找到可用的 Free 账号', 'warning');
      }
      return;
    }

    // 高级用户无限制使用
    const maxAvailable = freeAccounts.length;

    // 移除已存在的弹窗
    const existing = document.getElementById('batchBindConfigModal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'batchBindConfigModal';
    modal.className = 'modal-overlay';
    modal.style.cssText = 'display: flex; z-index: 10002;';
    modal.innerHTML = `
      <div class="modal-dialog modern-modal" style="max-width: 400px; width: 90%;" onclick="event.stopPropagation()">
        <div class="modern-modal-header" style="padding: 16px 20px;">
          <div class="modal-title-row">
            <i data-lucide="layers" style="width: 20px; height: 20px; color: #3b82f6;"></i>
            <h3 style="margin: 0; font-size: 16px; font-weight: 600;">批量绑卡配置</h3>
          </div>
          <button class="modal-close-btn" onclick="AutoBindCard.closeBatchBindConfigModal()" style="width: 28px; height: 28px;">
            <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          </button>
        </div>
        
        <div class="modern-modal-body" style="padding: 20px;">
          <!-- 账号信息 -->
          <div style="background: #f8fafc; border-radius: 8px; padding: 12px 16px; margin-bottom: 16px;">
            <div style="display: flex; justify-content: space-between; font-size: 13px;">
              <span style="color: #64748b;">可用 Free 账号</span>
              <span style="color: #1e293b; font-weight: 600;">${freeAccounts.length} 个</span>
            </div>
          </div>

          <!-- 绑卡数量 -->
          <div style="margin-bottom: 16px;">
            <label style="font-size: 13px; font-weight: 500; color: #1e293b; display: block; margin-bottom: 8px;">绑卡数量</label>
            <input type="number" id="batchBindCount" min="1" max="${maxAvailable}" value="${Math.min(5, maxAvailable)}" 
              style="width: 100%; padding: 10px 12px; border: 1px solid #e2e8f0; border-radius: 8px; font-size: 14px; outline: none;"
              oninput="AutoBindCard.validateBatchCount(this, ${maxAvailable})">
            <div style="font-size: 11px; color: #94a3b8; margin-top: 4px;">共 ${freeAccounts.length} 个 Free 账号可处理</div>
          </div>

          <!-- 并发线程 -->
          <div style="margin-bottom: 16px; position: relative;">
            <label style="font-size: 13px; font-weight: 500; color: #1e293b; display: block; margin-bottom: 8px;">并发线程</label>
            <!-- 自定义下拉菜单 -->
            <div class="custom-select-container" style="position: relative;">
              <div id="batchBindConcurrencyTrigger" class="custom-select-trigger"
                onclick="AutoBindCard.toggleConcurrencyDropdown()"
                style="display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; 
                       border: 1px solid #e2e8f0; border-radius: 8px; cursor: pointer;
                       background: rgba(255, 255, 255, 0.95); font-size: 14px;">
                <span id="batchBindConcurrencyLabel">3 个线程</span>
                <i data-lucide="chevron-down" style="width: 16px; height: 16px; color: #86868b;"></i>
              </div>
              <div id="batchBindConcurrencyDropdown" class="custom-select-dropdown" 
                style="display: none; position: absolute; top: 100%; left: 0; right: 0; z-index: 1000;
                       background: rgba(255, 255, 255, 0.95); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
                       border: 1px solid #e2e8f0; border-radius: 8px; margin-top: 4px;
                       max-height: 200px; overflow-y: auto; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);">
                <div class="custom-select-option" data-value="1" onclick="AutoBindCard.selectConcurrency(1, '1 个线程（顺序执行）')"
                  style="padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;"
                  onmouseover="this.style.background='rgba(59, 130, 246, 0.1)'" onmouseout="this.style.background='transparent'">
                  1 个线程（顺序执行）
                </div>
                <div class="custom-select-option" data-value="2" onclick="AutoBindCard.selectConcurrency(2, '2 个线程')"
                  style="padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;"
                  onmouseover="this.style.background='rgba(59, 130, 246, 0.1)'" onmouseout="this.style.background='transparent'">
                  2 个线程
                </div>
                <div class="custom-select-option selected" data-value="3" onclick="AutoBindCard.selectConcurrency(3, '3 个线程')"
                  style="padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px; background: rgba(59, 130, 246, 0.1);"
                  onmouseover="this.style.background='rgba(59, 130, 246, 0.15)'" onmouseout="this.style.background='rgba(59, 130, 246, 0.1)'">
                  3 个线程
                </div>
                <div class="custom-select-option" data-value="4" onclick="AutoBindCard.selectConcurrency(4, '4 个线程')"
                  style="padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;"
                  onmouseover="this.style.background='rgba(59, 130, 246, 0.1)'" onmouseout="this.style.background='transparent'">
                  4 个线程
                </div>
                <div class="custom-select-option" data-value="5" onclick="AutoBindCard.selectConcurrency(5, '5 个线程（最大）')"
                  style="padding: 10px 14px; cursor: pointer; transition: background 0.2s; font-size: 13px;"
                  onmouseover="this.style.background='rgba(59, 130, 246, 0.1)'" onmouseout="this.style.background='transparent'">
                  5 个线程（最大）
                </div>
              </div>
              <!-- 隐藏的input用于存储选中值 -->
              <input type="hidden" id="batchBindConcurrency" value="3">
            </div>
            <div style="font-size: 11px; color: #94a3b8; margin-top: 4px;">每批次完成后等待15秒再处理下一批</div>
          </div>

          <!-- 配置预览 -->
          <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 12px 16px;">
            <div style="font-size: 12px; font-weight: 500; color: #1e40af; margin-bottom: 8px;">当前配置</div>
            <div style="font-size: 12px; color: #3b82f6;">
              <div>• 虚拟卡模式: ${this.config.cardMode === 'bin' ? '卡号段生成' : '完整卡信息'}</div>
              <div>• 账单信息: 每次随机生成</div>
              <div>• 填写模式: 自动填写（无痕浏览器）</div>
            </div>
          </div>

          <!-- 风险提示：虚拟卡来源 & 成品号建议 -->
          <div style="background: #fffbeb; border: 1px solid #fde68a; border-radius: 8px; padding: 12px 14px; margin-top: 12px; display: flex; gap: 10px; align-items: flex-start;">
            <i data-lucide="alert-triangle" style="width: 16px; height: 16px; color: #d97706; flex-shrink: 0; margin-top: 2px;"></i>
            <div style="font-size: 12px; color: #92400e; line-height: 1.7;">
              请填入<strong style="color: #78350f;">自己的虚拟卡</strong>，或者批量导入您本人的虚拟卡。服务器卡仅做测试，建议购买<strong style="color: #78350f;">成品号</strong>以解决 IP 风控、设备标记与环境风控问题。
            </div>
          </div>
        </div>
        
        <div class="modern-modal-footer" style="padding: 14px 20px; display: flex; gap: 12px;">
          <button class="btn btn-secondary" onclick="AutoBindCard.closeBatchBindConfigModal()" style="flex: 1;">
            取消
          </button>
          <button class="btn btn-primary" onclick="AutoBindCard.startBatchBindFromModal()" style="flex: 1;">
            <i data-lucide="play" style="width: 16px; height: 16px;"></i> 开始批量绑卡
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    if (typeof lucide !== 'undefined') lucide.createIcons();
  },

  /**
   * 验证批量绑卡数量输入
   */
  validateBatchCount(input, max) {
    let value = parseInt(input.value) || 1;
    if (value < 1) value = 1;
    if (value > max) value = max;
    input.value = value;
  },

  /**
   * 关闭批量绑卡配置弹窗
   */
  closeBatchBindConfigModal() {
    const modal = document.getElementById('batchBindConfigModal');
    if (modal) modal.remove();
  },

  /**
   * 切换并发线程下拉框显示/隐藏
   */
  toggleConcurrencyDropdown() {
    const dropdown = document.getElementById('batchBindConcurrencyDropdown');
    if (!dropdown) return;

    const isVisible = dropdown.style.display !== 'none';
    dropdown.style.display = isVisible ? 'none' : 'block';

    // 点击其他区域关闭下拉框
    if (!isVisible) {
      const closeHandler = (e) => {
        if (!e.target.closest('#batchBindConcurrencyDropdown') &&
          !e.target.closest('#batchBindConcurrencyTrigger')) {
          dropdown.style.display = 'none';
          document.removeEventListener('click', closeHandler);
        }
      };
      // 延迟添加监听器，避免立即触发
      setTimeout(() => document.addEventListener('click', closeHandler), 10);
    }

    // 刷新图标
    if (typeof lucide !== 'undefined') lucide.createIcons();
  },

  /**
   * 选择并发线程数
   * @param {number} value - 线程数
   * @param {string} label - 显示文本
   */
  selectConcurrency(value, label) {
    // 更新隐藏input的值
    const hiddenInput = document.getElementById('batchBindConcurrency');
    if (hiddenInput) hiddenInput.value = value;

    // 更新显示文本
    const labelEl = document.getElementById('batchBindConcurrencyLabel');
    if (labelEl) labelEl.textContent = label;

    // 更新选中状态样式
    const dropdown = document.getElementById('batchBindConcurrencyDropdown');
    if (dropdown) {
      dropdown.querySelectorAll('.custom-select-option').forEach(opt => {
        if (parseInt(opt.dataset.value) === value) {
          opt.classList.add('selected');
          opt.style.background = 'rgba(59, 130, 246, 0.1)';
        } else {
          opt.classList.remove('selected');
          opt.style.background = 'transparent';
        }
      });
      // 关闭下拉框
      dropdown.style.display = 'none';
    }
  },


  /**
   * 从配置弹窗启动批量绑卡
   */
  async startBatchBindFromModal() {
    const countInput = document.getElementById('batchBindCount');
    const concurrencySelect = document.getElementById('batchBindConcurrency');

    const count = parseInt(countInput?.value) || 5;
    const concurrency = parseInt(concurrencySelect?.value) || 3;

    // 关闭配置弹窗
    this.closeBatchBindConfigModal();

    // 启动批量绑卡
    await this.startBatchBind(count, concurrency);
  },

  /**
   * 批量绑卡 - 读取所有 free 账号并执行批量绑卡
   * @param {number} maxCount - 最大绑定数量，不传则处理所有账号
   * @param {number} concurrency - 并发数量，默认1
   */
  async startBatchBind(maxCount, concurrency = 1) {
    // 检查是否为高级授权（只有高级授权可以使用批量绑卡）
    try {
      const membershipResult = await window.ipcRenderer.invoke('get-membership-status');
      const membershipData = membershipResult.success ? membershipResult.data.membershipData : {};
      const isVip = membershipResult.success ? membershipResult.data.isVip : false;

      if (window.MembershipManager && !window.MembershipManager.canUseBatchBindCard(membershipData)) {
        if (typeof showCenterMessage === 'function') {
          showCenterMessage('批量绑卡功能仅限高级授权使用，请激活高级模式后使用', 'warning', 3000);
        }
        return;
      }

      // 绑卡限制已移除 - 高级用户无限制使用批量绑卡
    } catch (error) {
      console.error('获取授权状态失败:', error);
    }

    try {
      // 获取所有账号
      const result = await window.ipcRenderer.invoke('get-accounts');
      const allAccounts = result.success ? result.accounts : [];

      // 筛选 free 账号
      let freeAccounts = allAccounts.filter(acc => {
        const accountType = (acc.type || '').toLowerCase().trim();
        return !accountType || accountType === 'free';
      });

      if (freeAccounts.length === 0) {
        if (typeof showCenterMessage === 'function') {
          showCenterMessage('没有找到可用的 free 账号', 'warning');
        }
        return;
      }

      // 批量模式：检查是否有卡片可用，并重置轮询索引
      if (this.config.cardMode === 'batch') {
        // 先解析一次确保卡片列表是最新的
        this.parseBatchCards();
        if (this.batchCardList.length === 0) {
          if (typeof showCenterMessage === 'function') {
            showCenterMessage('请先在【批量导入】中添加虚拟卡', 'warning');
          }
          return;
        }
        // 重置轮询索引
        this.batchCardIndex = 0;
      }

      // 如果指定了数量，则只取前N个
      if (maxCount && maxCount > 0 && maxCount < freeAccounts.length) {
        freeAccounts = freeAccounts.slice(0, maxCount);
      }

      // 高级用户无限制 - 直接处理

      // 限制并发数量范围
      const actualConcurrency = Math.max(1, Math.min(concurrency, 5, freeAccounts.length));

      // 显示批量进度弹窗
      this.showBatchProgressModal(freeAccounts.length);
      this.addBatchLog(`并发数量: ${actualConcurrency}`, 'info');
      // 显示卡片模式信息
      if (this.config.cardMode === 'batch') {
        this.addBatchLog(`卡片模式: 批量导入 (${this.batchCardList.length} 张卡轮询)`, 'info');
      } else if (this.config.cardMode === 'bin') {
        this.addBatchLog(`卡片模式: 卡号段生成`, 'info');
      } else {
        this.addBatchLog(`卡片模式: 完整卡信息`, 'info');
      }

      let successCount = 0;
      let failCount = 0;
      let processedCount = 0;
      // 记录每个处理的账号信息（用于后续检测绑卡状态）
      const processedAccounts = [];

      // 处理单个账号的函数
      const processAccount = async (account, index) => {
        const currentIndex = index + 1;
        this.addBatchLog(`[${currentIndex}/${freeAccounts.length}] 开始处理: ${account.email}`, 'info');

        // 记录账号的原始类型（用于后续检测）
        const originalType = (account.type || '').toLowerCase().trim() || 'free';
        const accountInfo = {
          id: account.id,
          email: account.email,
          originalType: originalType
        };

        try {
          // 根据配置生成虚拟卡信息（复用自动绑卡的配置）
          let cardInfo;
          if (this.config.cardMode === 'bin') {
            // 使用卡号段生成随机卡号
            cardInfo = this.generateCardInfo();
            this.addBatchLog(`  → 使用卡号段生成虚拟卡`, 'info');
          } else if (this.config.cardMode === 'batch') {
            // 批量模式：轮询使用批量导入的卡片
            const batchCard = this.getNextBatchCard();
            if (!batchCard) {
              throw new Error('批量卡片列表为空，请先导入卡片');
            }
            cardInfo = batchCard;
            this.addBatchLog(`  → 使用批量导入卡片 (第${this.batchCardIndex === 0 ? this.batchCardList.length : this.batchCardIndex}/${this.batchCardList.length}张)`, 'info');
          } else {
            // 使用配置的完整卡号
            cardInfo = {
              cardNumber: this.config.cardNumber,
              month: this.config.cardExpMonth,
              year: this.config.cardExpYear,
              cvv: this.config.cardCvv
            };
            this.addBatchLog(`  → 使用配置的完整卡号`, 'info');
          }

          // 根据账单模式获取账单信息
          let billingConfig;
          if (this.config.billingMode === 'custom') {
            if (!this.config.billingName) {
              this.addBatchLog(`  ⚠ 跳过：自定义模式但未填写持卡人姓名`, 'warning');
              accountInfo.skipped = true;
              accountInfo.skipReason = '未填写持卡人姓名';
              processedAccounts.push(accountInfo);
              return;
            }
            billingConfig = {
              name: this.config.billingName,
              country: this.config.billingCountry || 'CN',
              province: this.config.billingState || '',
              city: this.config.billingCity || '',
              district: this.config.billingDistrict || '',
              address: this.config.billingAddress || '',
              address2: this.config.billingAddress2 || '',
              postalCode: this.config.billingPostalCode || ''
            };
            this.addBatchLog(`  → 使用自定义账单信息: ${billingConfig.name}`, 'info');
          } else {
            const currentCountry = this.config.billingCountry || 'CN';
            const randomName = this.generateRandomName(currentCountry);
            const randomAddress = this.generateRandomAddress(currentCountry);
            billingConfig = {
              name: randomName,
              country: randomAddress.country || currentCountry,
              province: randomAddress.province || '',
              city: randomAddress.city,
              district: randomAddress.district || '',
              address: randomAddress.address,
              address2: randomAddress.address2 || '',
              postalCode: randomAddress.postalCode
            };
            this.addBatchLog(`  → 使用随机账单信息（国家: ${currentCountry}）: ${billingConfig.name}`, 'info');
          }

          // 人机验证 - 使用内嵌验证弹窗
          this.addBatchLog(`  → 请完成人机验证...`, 'info');
          let turnstileToken = null;
          try {
            const tokenResult = await TurnstileService.getToken();
            console.log('[Batch] Turnstile result:', tokenResult);
            if (tokenResult.success && tokenResult.token) {
              turnstileToken = tokenResult.token;
              this.addBatchLog(`  ✓ 人机验证成功 (Token length: ${turnstileToken.length})`, 'success');
            } else {
              this.addBatchLog(`  ⚠ 人机验证返回空Token: ${JSON.stringify(tokenResult)}`, 'warning');
              throw new Error(tokenResult.error || '验证失败');
            }
          } catch (e) {
            throw new Error('人机验证失败或被取消: ' + e.message);
          }

          // 调用 get-payment-link 传递卡片和账单信息
          this.addBatchLog(`  → 启动浏览器并登录...`, 'info');

          if (!turnstileToken) {
            this.addBatchLog(`  ⚠ 警告: Turnstile Token 为空, 即将调用 get-payment-link`, 'warning');
          }

          const linkResult = await window.ipcRenderer.invoke('get-payment-link', {
            email: account.email,
            password: account.password,
            card: cardInfo,
            billing: billingConfig,
            turnstileToken: turnstileToken
          });

          // 标记浏览器已打开
          accountInfo.browserOpened = true;
          accountInfo.autoFillSuccess = linkResult.success;

          if (linkResult.success) {
            this.addBatchLog(`  ✓ 浏览器已打开，等待用户完成验证码和确认订阅`, 'success');
          } else {
            this.addBatchLog(`  ⚠ 失败: ${linkResult.error || '未知错误'}`, 'warning');
          }

          // 增加使用次数
          await this.incrementUsage();

          // 记录成功（浏览器已打开，需要等待用户确认订阅）
          successCount++;
          this.addBatchLog(`  ✓ 账号 ${currentIndex}/${freeAccounts.length} 处理完成`, 'success');

        } catch (error) {
          failCount++;
          accountInfo.autoFillSuccess = false;
          accountInfo.error = error.message;
          this.addBatchLog(`  ✗ 失败: ${error.message}`, 'error');
        }

        // 记录处理的账号信息（无论成功失败都记录，用于后续检测）
        processedAccounts.push(accountInfo);

        // 更新已处理数量和进度
        processedCount++;
        this.updateBatchProgress(processedCount, freeAccounts.length, account.email, successCount, failCount);
      };

      // 分批并发处理账号
      // 注意：Turnstile 验证窗口是单例的，不能并发验证，因此采用以下策略：
      // 1. 先串行完成当前批次所有账号的人机验证
      // 2. 收集好所有 token 后，再并发执行后续操作
      for (let i = 0; i < freeAccounts.length; i += actualConcurrency) {
        const batch = freeAccounts.slice(i, i + actualConcurrency);

        // Step 1: 串行收集当前批次所有账号的 Turnstile Token
        this.addBatchLog(`\n--- 第 ${Math.floor(i / actualConcurrency) + 1} 批次（共${batch.length}个账号）---`, 'info');
        this.addBatchLog(`开始串行完成人机验证（每次需用户手动点击）...`, 'info');

        const batchTokens = []; // 存储 {account, index, token, cardInfo, billingConfig} 或 {account, error}

        for (let j = 0; j < batch.length; j++) {
          const account = batch[j];
          const globalIndex = i + j;
          const currentIndex = globalIndex + 1;

          this.addBatchLog(`[${currentIndex}/${freeAccounts.length}] 准备验证: ${account.email}`, 'info');

          // 准备账号信息
          const originalType = (account.type || '').toLowerCase().trim() || 'free';
          const accountInfo = {
            id: account.id,
            email: account.email,
            originalType: originalType
          };

          try {
            // 生成卡片信息
            let cardInfo;
            if (this.config.cardMode === 'bin') {
              cardInfo = this.generateCardInfo();
              this.addBatchLog(`  → 使用卡号段生成虚拟卡`, 'info');
            } else if (this.config.cardMode === 'batch') {
              const batchCard = this.getNextBatchCard();
              if (!batchCard) {
                throw new Error('批量卡片列表为空，请先导入卡片');
              }
              cardInfo = batchCard;
              this.addBatchLog(`  → 使用批量导入卡片 (第${this.batchCardIndex === 0 ? this.batchCardList.length : this.batchCardIndex}/${this.batchCardList.length}张)`, 'info');
            } else {
              cardInfo = {
                cardNumber: this.config.cardNumber,
                month: this.config.cardExpMonth,
                year: this.config.cardExpYear,
                cvv: this.config.cardCvv
              };
              this.addBatchLog(`  → 使用配置的完整卡号`, 'info');
            }

            // 生成账单信息
            let billingConfig;
            if (this.config.billingMode === 'custom') {
              if (!this.config.billingName) {
                throw new Error('自定义模式但未填写持卡人姓名');
              }
              billingConfig = {
                name: this.config.billingName,
                country: this.config.billingCountry || 'CN',
                province: this.config.billingState || '',
                city: this.config.billingCity || '',
                district: this.config.billingDistrict || '',
                address: this.config.billingAddress || '',
                address2: this.config.billingAddress2 || '',
                postalCode: this.config.billingPostalCode || ''
              };
              this.addBatchLog(`  → 使用自定义账单信息: ${billingConfig.name}`, 'info');
            } else {
              const currentCountry = this.config.billingCountry || 'CN';
              const randomName = this.generateRandomName(currentCountry);
              const randomAddress = this.generateRandomAddress(currentCountry);
              billingConfig = {
                name: randomName,
                country: randomAddress.country || currentCountry,
                province: randomAddress.province || '',
                city: randomAddress.city,
                district: randomAddress.district || '',
                address: randomAddress.address,
                address2: randomAddress.address2 || '',
                postalCode: randomAddress.postalCode
              };
              this.addBatchLog(`  → 使用随机账单信息（国家: ${currentCountry}）: ${billingConfig.name}`, 'info');
            }

            // 串行执行人机验证（关键：这里是阻塞的，等待用户完成验证后再继续下一个）
            this.addBatchLog(`  → 请完成人机验证...`, 'info');
            const tokenResult = await TurnstileService.getToken();
            console.log(`[Batch] Turnstile result for ${account.email}:`, tokenResult);

            if (tokenResult.success && tokenResult.token) {
              this.addBatchLog(`  ✓ 人机验证成功 (Token length: ${tokenResult.token.length})`, 'success');
              batchTokens.push({
                account,
                globalIndex,
                token: tokenResult.token,
                cardInfo,
                billingConfig,
                accountInfo
              });
            } else {
              this.addBatchLog(`  ⚠ 人机验证失败: ${tokenResult.error || '未知错误'}`, 'warning');
              throw new Error(tokenResult.error || '验证失败');
            }
          } catch (e) {
            this.addBatchLog(`  ✗ 验证失败: ${e.message}`, 'error');
            batchTokens.push({
              account,
              globalIndex,
              error: e.message,
              accountInfo: {
                id: account.id,
                email: account.email,
                originalType: (account.type || '').toLowerCase().trim() || 'free',
                autoFillSuccess: false,
                error: e.message
              }
            });
          }
        }

        // Step 2: 并发执行后续操作（登录、获取支付链接）
        this.addBatchLog(`\n本批次验证完成，开始并发获取支付链接...`, 'info');

        const batchPromises = batchTokens.map(async (item) => {
          const { account, globalIndex, accountInfo } = item;
          const currentIndex = globalIndex + 1;

          // 如果验证阶段就失败了，直接记录失败
          if (item.error) {
            failCount++;
            processedAccounts.push(item.accountInfo);
            processedCount++;
            this.updateBatchProgress(processedCount, freeAccounts.length, account.email, successCount, failCount);
            return;
          }

          const { token, cardInfo, billingConfig } = item;

          try {
            // 调用 get-payment-link 传递卡片和账单信息
            this.addBatchLog(`[${currentIndex}/${freeAccounts.length}] → 启动浏览器并登录: ${account.email}...`, 'info');

            const linkResult = await window.ipcRenderer.invoke('get-payment-link', {
              email: account.email,
              password: account.password,
              card: cardInfo,
              billing: billingConfig,
              turnstileToken: token
            });

            accountInfo.browserOpened = true;
            accountInfo.autoFillSuccess = linkResult.success;

            if (linkResult.success) {
              this.addBatchLog(`[${currentIndex}/${freeAccounts.length}] ✓ 浏览器已打开，等待用户完成`, 'success');
              successCount++;
            } else {
              this.addBatchLog(`[${currentIndex}/${freeAccounts.length}] ⚠ 失败: ${linkResult.error || '未知错误'}`, 'warning');
              failCount++;
              accountInfo.error = linkResult.error;
            }

            // 增加使用次数
            await this.incrementUsage();

          } catch (error) {
            failCount++;
            accountInfo.autoFillSuccess = false;
            accountInfo.error = error.message;
            this.addBatchLog(`[${currentIndex}/${freeAccounts.length}] ✗ 失败: ${error.message}`, 'error');
          }

          processedAccounts.push(accountInfo);
          processedCount++;
          this.updateBatchProgress(processedCount, freeAccounts.length, account.email, successCount, failCount);
        });

        // 等待当前批次完成
        await Promise.all(batchPromises);

        // 如果还有更多账号，等待一段时间让用户确认订阅
        if (i + actualConcurrency < freeAccounts.length) {
          this.addBatchLog(`\n等待${this.constants.BATCH_WAIT_TIME / 1000}秒后处理下一批账号...`, 'warning');
          await new Promise(resolve => setTimeout(resolve, this.constants.BATCH_WAIT_TIME));
        }
      }

      // 完成提示
      this.addBatchLog(`\n========== 批量绑卡完成 ==========`, 'info');
      this.addBatchLog(`成功: ${successCount} 个`, 'success');
      this.addBatchLog(`失败: ${failCount} 个`, failCount > 0 ? 'error' : 'info');

      // 保存处理的账号列表，用于关闭弹窗时检测绑卡状态
      this.batchProcessedAccounts = processedAccounts;

      if (typeof showCenterMessage === 'function') {
        showCenterMessage(`批量绑卡完成！成功: ${successCount}, 失败: ${failCount}`, successCount > 0 ? 'success' : 'error');
      }

    } catch (error) {
      console.error('批量绑卡失败:', error);
      this.addBatchLog(`批量绑卡失败: ${error.message}`, 'error');
      if (typeof showCenterMessage === 'function') {
        showCenterMessage('批量绑卡失败: ' + error.message, 'error');
      }
    }
  },

  /**
   * 显示批量进度弹窗
   */
  showBatchProgressModal(totalCount) {
    // 移除已存在的弹窗
    const existing = document.getElementById('batchBindProgressModal');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'batchBindProgressModal';
    modal.className = 'modal-overlay';
    modal.style.cssText = 'display: flex; z-index: 10003;';
    modal.innerHTML = `
      <div class="modal-dialog modern-modal" style="max-width: 500px; width: 90%;" onclick="event.stopPropagation()">
        <div class="modern-modal-header" style="padding: 16px 20px;">
          <div class="modal-title-row">
            <i data-lucide="zap" style="width: 20px; height: 20px; color: #f59e0b;"></i>
            <h3 style="margin: 0; font-size: 16px; font-weight: 600;">批量绑卡进行中</h3>
          </div>
          <button class="modal-close-btn" onclick="AutoBindCard.closeBatchProgressModal()" style="width: 28px; height: 28px;">
            <i data-lucide="x" style="width: 16px; height: 16px;"></i>
          </button>
        </div>
        
        <div class="modern-modal-body" style="padding: 20px;">
          <!-- 当前处理账号 -->
          <div style="margin-bottom: 16px;">
            <div style="font-size: 12px; color: #64748b; margin-bottom: 6px;">当前处理账号</div>
            <div id="batchCurrentEmail" style="font-size: 14px; font-weight: 500; color: #1e293b; font-family: monospace; background: #f8fafc; padding: 8px 12px; border-radius: 6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">等待开始...</div>
          </div>
          
          <!-- 进度条 -->
          <div style="margin-bottom: 16px;">
            <div style="display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 6px;">
              <span style="color: #64748b;">进度</span>
              <span id="batchProgressText" style="color: #2563eb; font-weight: 600;">0/${totalCount}</span>
            </div>
            <div style="height: 6px; background: #e2e8f0; border-radius: 3px; overflow: hidden;">
              <div id="batchProgressFill" style="height: 100%; background: linear-gradient(90deg, #2563eb, #3b82f6); transition: width 0.3s; width: 0%;"></div>
            </div>
          </div>
          
          <!-- 统计 -->
          <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; margin-bottom: 16px;">
            <div style="padding: 10px; background: #f0fdf4; border-radius: 8px; text-align: center; border: 1px solid #86efac;">
              <div style="font-size: 20px; font-weight: 700; color: #22c55e;" id="batchSuccessCount">0</div>
              <div style="font-size: 11px; color: #16a34a; margin-top: 2px;">成功</div>
            </div>
            <div style="padding: 10px; background: #fef2f2; border-radius: 8px; text-align: center; border: 1px solid #fecaca;">
              <div style="font-size: 20px; font-weight: 700; color: #ef4444;" id="batchFailCount">0</div>
              <div style="font-size: 11px; color: #dc2626; margin-top: 2px;">失败</div>
            </div>
            <div style="padding: 10px; background: #eff6ff; border-radius: 8px; text-align: center; border: 1px solid #93c5fd;">
              <div style="font-size: 20px; font-weight: 700; color: #3b82f6;" id="batchTotalCount">${totalCount}</div>
              <div style="font-size: 11px; color: #2563eb; margin-top: 2px;">总计</div>
            </div>
          </div>
          
          <!-- 日志 -->
          <div style="margin-bottom: 0;">
            <div style="font-size: 12px; color: #64748b; margin-bottom: 6px;">操作日志</div>
            <div id="batchLogContent" style="max-height: 200px; overflow-y: auto; background: #18181b; border-radius: 6px; padding: 10px 12px; font-family: 'SF Mono', Monaco, monospace; font-size: 11px; color: #a1a1aa; line-height: 1.6;">
              <div style="color: #86868b;">正在启动批量绑卡...</div>
            </div>
          </div>
        </div>
        
        <div class="modern-modal-footer" style="padding: 14px 20px;">
          <button class="btn btn-secondary" onclick="AutoBindCard.closeBatchProgressModal()" style="font-size: 13px; padding: 8px 16px;">
            关闭
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    if (typeof lucide !== 'undefined') lucide.createIcons();
  },

  /**
   * 更新批量进度
   */
  updateBatchProgress(current, total, email, successCount, failCount) {
    const progressText = document.getElementById('batchProgressText');
    const progressFill = document.getElementById('batchProgressFill');
    const currentEmailEl = document.getElementById('batchCurrentEmail');
    const successCountEl = document.getElementById('batchSuccessCount');
    const failCountEl = document.getElementById('batchFailCount');

    if (progressText) progressText.textContent = `${current}/${total}`;
    if (progressFill) progressFill.style.width = `${(current / total) * 100}%`;
    if (currentEmailEl) currentEmailEl.textContent = email || '处理中...';
    if (successCountEl) successCountEl.textContent = successCount;
    if (failCountEl) failCountEl.textContent = failCount;
  },

  /**
   * 添加批量日志
   */
  addBatchLog(message, type = 'info') {
    const container = document.getElementById('batchLogContent');
    if (!container) return;

    const colors = {
      info: '#a1a1aa',
      success: '#22c55e',
      error: '#ef4444',
      warning: '#f59e0b'
    };

    const div = document.createElement('div');
    div.style.color = colors[type] || colors.info;
    div.textContent = message;
    container.appendChild(div);
    container.scrollTop = container.scrollHeight;
  },

  /**
   * 关闭批量进度弹窗
   * 关闭时检测绑卡状态（仅在弹窗真正关闭时检测）
   */
  async closeBatchProgressModal() {
    const modal = document.getElementById('batchBindProgressModal');
    if (!modal) return; // 弹窗不存在，直接返回

    // 移除弹窗
    modal.remove();

    // 等待一小段时间确保弹窗已从DOM中移除
    await new Promise(resolve => setTimeout(resolve, 100));

    // 再次检查弹窗是否真的关闭了（如果弹窗没有关闭，不检测）
    const stillExists = document.getElementById('batchBindProgressModal');
    if (stillExists) {
      console.log('[批量绑卡] 弹窗未完全关闭，跳过检测');
      return;
    }

    // 弹窗已关闭，开始检测绑卡状态
    if (this.batchProcessedAccounts && this.batchProcessedAccounts.length > 0) {
      console.log('[批量绑卡] 弹窗已关闭，开始检测绑卡状态...');

      // 显示检测提示
      if (typeof showToast === 'function') {
        showToast('开始检测绑卡状态...', 'info', 3000);
      }

      // 检测每个账号的绑卡状态
      const checkResults = await this.checkBatchBindStatus(this.batchProcessedAccounts);

      // 刷新账号列表
      if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
        await AccountManager.loadAccounts();
      }

      // 显示检测结果
      if (checkResults.failedAccounts.length > 0) {
        const failedEmails = checkResults.failedAccounts.map(acc => acc.email).join('\n');
        if (typeof showCustomAlert === 'function') {
          showCustomAlert(
            `批量绑卡检测完成\n\n` +
            `✅ 成功: ${checkResults.successCount} 个\n` +
            `⚠️ 可能失败: ${checkResults.failCount} 个\n\n` +
            `可能失败的账号:\n${failedEmails}`,
            'warning'
          );
        } else if (typeof showToast === 'function') {
          showToast(`绑卡检测完成！成功 ${checkResults.successCount} 个，可能失败 ${checkResults.failCount} 个`, 'warning', 8000);
        }
      } else if (checkResults.successCount > 0) {
        if (typeof showToast === 'function') {
          showToast(`批量绑卡检测完成！成功 ${checkResults.successCount} 个`, 'success', 5000);
        }
      }

      // 清空处理的账号列表
      this.batchProcessedAccounts = [];
    }
  },

  /**
   * 等待卡信息弹窗关闭
   */
  async waitForCardInfoModalClose() {
    return new Promise((resolve) => {
      // 检查弹窗是否存在
      const checkModal = setInterval(() => {
        const modal = document.getElementById('cardInfoDisplayModal');
        if (!modal) {
          clearInterval(checkModal);
          resolve();
        }
      }, this.constants.MODAL_CHECK_INTERVAL); // 使用常量配置的检查间隔
    });
  }
};

// 全局函数
function openAutoBindCardModal() {
  AutoBindCard.openModal();
}

// 批量绑卡全局函数 - 一键读取所有 free 账号并批量绑卡
function startBatchBindCard() {
  AutoBindCard.startBatchBind();
}

// 初始化
if (typeof window !== 'undefined') {
  window.AutoBindCard = AutoBindCard;
  window.startBatchBindCard = startBatchBindCard; // 导出到window供按钮调用
  AutoBindCard.init();
}
