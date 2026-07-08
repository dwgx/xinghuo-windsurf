// renderer.js - 渲染进程脚本
// 将 ipcRenderer 挂载到 window 对象，供全局使用
window.ipcRenderer = require('electron').ipcRenderer;

/**
 * 安全绑定遮罩层点击关闭（防止拖选文字时误关闭弹窗）
 * 只有当 mousedown 和 click 都直接落在遮罩层（而非弹窗内容区）时才触发关闭。
 * 解决：用户在弹窗内输入框拖选文字 → 鼠标划出对话框边界 → mouseup 落在遮罩层 →
 *       浏览器在遮罩层触发 click → 意外关闭弹窗 的问题。
 * @param {HTMLElement} overlay - 遮罩层元素
 * @param {Function} closeFn - 关闭回调（接收 event 参数）
 */
function bindSafeOverlayClose(overlay, closeFn) {
  let mouseDownOnOverlay = false;
  overlay.addEventListener('mousedown', (e) => {
    mouseDownOnOverlay = (e.target === overlay);
  });
  overlay.addEventListener('click', (e) => {
    if (mouseDownOnOverlay && e.target === overlay) {
      closeFn(e);
    }
    mouseDownOnOverlay = false;
  });
}

// HTML 特殊字符转义，防止 XSS 注入（renderer.js 本地版本）
function escapeHtmlRenderer(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 重置按钮：通过 AbortController 移除旧事件监听，绑定新的点击处理函数
 * @param {HTMLElement} btn - 要重置的按钮元素
 * @param {string} text - 按钮文本
 * @param {Function} handler - 新的点击处理函数
 * @param {string} [className] - 可选，CSS 类名
 * @returns {HTMLElement} 原按钮元素引用
 */
function resetButtonWithHandler(btn, text, handler, className) {
  btn.style.display = 'inline-block';
  btn.textContent = text;
  
  // 使用 AbortController 取消旧事件，避免克隆 DOM 导致状态丢失
  if (btn._abortController) {
    btn._abortController.abort();
  }
  btn._abortController = new AbortController();
  
  btn.addEventListener('click', function (e) {
    e.preventDefault();
    e.stopPropagation();
    handler();
  }, { signal: btn._abortController.signal });
  
  if (className) btn.className = className;
  return btn;
}

// ==================== 窗口控制函数 ====================
// 窗口最小化
async function windowMinimize() {
  try {
    await window.ipcRenderer.invoke('window-minimize');
  } catch (error) {
    console.error('窗口最小化失败:', error);
  }
}

// 窗口最大化/还原
async function windowMaximize() {
  try {
    await window.ipcRenderer.invoke('window-maximize');
    // 更新图标（最大化时显示还原图标）
    const icon = document.getElementById('maximizeIcon');
    if (icon) {
      // 延迟检查窗口状态（因为状态更新需要时间）
      setTimeout(() => {
        try {
          // 通过IPC获取窗口状态
          window.ipcRenderer.invoke('get-window-state').then(state => {
            if (state && state.isMaximized) {
              icon.setAttribute('data-lucide', 'minimize-2');
            } else {
              icon.setAttribute('data-lucide', 'square');
            }
            if (window.lucide) window.lucide.createIcons();
          }).catch(() => {
            // 如果获取状态失败，切换图标（简单切换）
            const currentIcon = icon.getAttribute('data-lucide');
            if (currentIcon === 'square') {
              icon.setAttribute('data-lucide', 'minimize-2');
            } else {
              icon.setAttribute('data-lucide', 'square');
            }
            if (window.lucide) window.lucide.createIcons();
          });
        } catch (e) {
          // 如果无法获取窗口状态，简单切换图标
          const currentIcon = icon.getAttribute('data-lucide');
          if (currentIcon === 'square') {
            icon.setAttribute('data-lucide', 'minimize-2');
          } else {
            icon.setAttribute('data-lucide', 'square');
          }
          if (window.lucide) window.lucide.createIcons();
        }
      }, 150);
    }
  } catch (error) {
    console.error('窗口最大化/还原失败:', error);
  }
}

// 窗口关闭
async function windowClose() {
  try {
    await window.ipcRenderer.invoke('window-close');
  } catch (error) {
    console.error('窗口关闭失败:', error);
  }
}

// 窗口控制按钮事件绑定（DOM加载完成后）
function initWindowControls() {
  const windowControls = {
    'min-btn': windowMinimize,
    'max-btn': windowMaximize,
    'close-btn': windowClose
  };

  for (const [id, handler] of Object.entries(windowControls)) {
    const element = document.getElementById(id);
    if (element) {
      element.addEventListener('click', handler);
    }
  }

  // 初始化图标
  if (window.lucide && window.lucide.createIcons) {
    setTimeout(() => {
      window.lucide.createIcons();
    }, 100);
  }
}

// 页面加载完成后初始化窗口控制
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initWindowControls);
} else {
  initWindowControls();
}

// ==================== 密码策略切换警告 ====================
/**
 * 密码模式切换事件处理函数
 * 当用户选择"使用账号名作为密码"时显示安全风险警告
 * @param {string} mode - 选中的密码模式 ('random' 或 'email')
 */
function onPasswordModeChange(mode) {
  if (mode === 'email') {
    // 用户选择了"使用账号名作为密码"，显示安全风险警告
    if (typeof showCustomAlert === 'function') {
      showCustomAlert(
        '⚠️ 安全风险提示\n\n使用账号名作为密码存在以下风险：\n\n1. 密码过于简单，容易被破解\n2. 账号和密码相同，安全性极低\n3. 可能导致账号被盗或绑卡失败\n\n推荐使用"生成高强度随机密码"确保账号安全。',
        'warning',
        '我已了解风险'
      );
    } else {
      // 如果 showCustomAlert 未定义，使用原生 alert
      alert('⚠️ 安全风险提示\n\n使用账号名作为密码可能导致账号安全性降低，建议使用高强度随机密码。');
    }
    console.log('⚠️ 用户选择了不安全的密码策略: 使用账号名作为密码');
  } else {
    console.log('✅ 用户选择了安全的密码策略: 生成高强度随机密码');
  }
}

// 加载 axios 模块到全局 window 对象，供 accountQuery.js 等模块使用
try {
  window.axios = require('axios');
  console.log('✅ Axios 模块加载成功');
} catch (error) {
  console.error('❌ Axios 模块加载失败:', error);
}

// 加载 protobufHelper 模块到全局 window 对象
try {
  window.protobufHelper = require('./js/protobufHelper');
  console.log('✅ protobufHelper 模块加载成功');
} catch (error) {
  console.error('❌ protobufHelper 模块加载失败:', error);
}

// 加载 WindsurfPostAuth 模块到全局 window 对象（auth1_ Token 交换为 session token）
try {
  window.WindsurfPostAuth = require('./js/windsurfPostAuth');
  console.log('✅ WindsurfPostAuth 模块加载成功');
} catch (error) {
  console.error('❌ WindsurfPostAuth 模块加载失败:', error);
}

// 加载 ApiKeyFiller 模块到全局 window 对象（双路兜底补齐 apiKey）
try {
  window.ApiKeyFiller = require('./js/apiKeyFiller');
  console.log('✅ ApiKeyFiller 模块加载成功');
} catch (error) {
  console.error('❌ ApiKeyFiller 模块加载失败:', error);
}

// 加载请求队列模块到全局 window 对象，确保同一时间只有一个请求
try {
  const { queuedRequest, getRequestQueue } = require('./js/requestQueue');
  window.queuedRequest = queuedRequest;
  window.getRequestQueue = getRequestQueue;
  console.log('✅ 请求队列模块加载成功');
} catch (error) {
  console.error('❌ 请求队列模块加载失败:', error);
}

// 加载 lucide 图标库
try {
  const lucideModule = require('lucide');
  window.lucide = lucideModule;
  window.lucideIcons = lucideModule.icons || lucideModule;
  console.log('✅ Lucide 图标库加载成功');

  // 创建全局的图标初始化函数
  window.initLucideIcons = function () {
    try {
      if (window.lucide && window.lucide.createIcons) {
        window.lucide.createIcons({ icons: window.lucideIcons });
      }
    } catch (error) {
      console.warn('初始化 Lucide 图标失败:', error);
    }
  };

  // 重写 lucide.createIcons 为我们的包装函数
  if (window.lucide && window.lucide.createIcons) {
    const originalCreateIcons = window.lucide.createIcons;
    window.lucide.createIcons = function (options) {
      try {
        if (!options || !options.icons) {
          return originalCreateIcons.call(window.lucide, { icons: window.lucideIcons });
        }
        return originalCreateIcons.call(window.lucide, options);
      } catch (error) {
        console.warn('创建图标失败:', error);
      }
    };
  }
} catch (error) {
  console.error('❌ Lucide 图标库加载失败:', error);
  // 提供一个空的函数避免报错
  window.lucide = {
    createIcons: () => console.warn('Lucide 图标库未加载')
  };
  window.lucideIcons = {};
  window.initLucideIcons = () => console.warn('Lucide 图标库未加载');
}

// ==================== 全局状态变量定义 ====================
// 强制更新状态标志
let isForceUpdateActive = false;
// 维护模式状态标志
let isMaintenanceModeActive = false;
// 应用退出标志
let isQuitting = false;
// 版本更新信息
let versionUpdateInfo = null;
// 版本检查冷却时间(15秒)
let lastVersionCheckTime = 0;
const versionCheckCooldown = 15000;

/**
 * 刷新所有数据（账号列表、域名配置等）
 */
async function refreshAllData() {
  try {
    console.log('🔄 开始刷新所有数据...');

    // 显示加载提示
    if (typeof showToast === 'function') {
      showToast('正在刷新所有数据...', 'info');
    }

    // 1. 刷新账号列表
    console.log('📋 刷新账号列表...');
    if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
      await AccountManager.loadAccounts();
    }

    // 2. 刷新域名配置
    console.log('🌐 刷新域名配置...');
    if (typeof window.DomainManager !== 'undefined' && window.DomainManager.init) {
      await window.DomainManager.init();
    }

    // 3. 刷新邮箱配置
    console.log('📧 刷新邮箱配置...');
    if (typeof loadEmailConfig === 'function') {
      await loadEmailConfig();
    }

    // 4. 刷新当前登录账号
    console.log('👤 刷新当前登录账号...');
    if (typeof refreshCurrentAccount === 'function') {
      await refreshCurrentAccount();
    }

    // 5. 重新初始化图标
    if (typeof lucide !== 'undefined' && lucide.createIcons) {
      lucide.createIcons({ icons: window.lucideIcons });
    }

    console.log('✅ 所有数据刷新完成');
    if (typeof showToast === 'function') {
      showToast('所有数据已刷新', 'success');
    }
  } catch (error) {
    console.error('❌ 刷新数据失败:', error);
    if (typeof showToast === 'function') {
      showToast('刷新失败: ' + error.message, 'error');
    } else {
      showCustomAlert('刷新失败: ' + error.message, 'error');
    }
  }
}

// 使用全局的 ipcRenderer (通过 window.ipcRenderer 访问)

// 引入 Electron shell 模块（全局使用）
const { shell } = require('electron');

/**
 * 原赞助弹窗已移除
 */

// 添加 fadeOut 动画
const style = document.createElement('style');
style.textContent = `
  @keyframes fadeOut {
    from { opacity: 1; }
    to { opacity: 0; }
  }
`;
document.head.appendChild(style);

// 全局错误捕获（仅静默记录，不弹窗打扰用户）
window.addEventListener('error', (event) => {
  console.error('全局错误:', event.error);
});

window.addEventListener('unhandledrejection', (event) => {
  console.error('未处理的Promise拒绝:', event.reason);
});

// 监听菜单栏的检查更新命令
window.ipcRenderer.on('check-for-updates', () => {
  checkForUpdates();
});

// 监听版本更新通知
window.ipcRenderer.on('version-update-available', (event, updateInfo) => {
  console.log('📢 收到版本更新通知:', updateInfo);

  // 验证更新信息的完整性
  if (!updateInfo || !updateInfo.currentVersion || !updateInfo.latestVersion) {
    console.error('❌ 版本更新通知数据不完整:', updateInfo);
    return;
  }

  // 只有确实需要更新时才显示弹窗
  if (updateInfo.hasUpdate) {
    console.log(`✅ 显示版本更新弹窗: ${updateInfo.currentVersion} -> ${updateInfo.latestVersion}`);
    showVersionUpdateModal(updateInfo);
  } else {
    console.log('ℹ️ 收到更新通知但无需更新，忽略');
  }
});

// 监听维护模式通知
window.ipcRenderer.on('maintenance-mode-active', (event, maintenanceInfo) => {
  console.log('收到维护模式通知:', maintenanceInfo);
  activateMaintenanceMode(maintenanceInfo);
});

// 监听维护模式结束通知
window.ipcRenderer.on('maintenance-mode-ended', () => {
  console.log('收到维护模式结束通知');
  deactivateMaintenanceMode();
});

// 监听 API 无法访问通知
window.ipcRenderer.on('api-unavailable', (event, errorInfo) => {
  console.error('收到 API 无法访问通知:', errorInfo);
  showApiUnavailableModal(errorInfo);
});

// 监听下载进度更新
window.ipcRenderer.on('download-update-progress', (event, progress) => {
  updateDownloadProgress(progress.percent, `正在下载... ${progress.percent}%`, false, progress);
});

// 监听共享账号变更（插件侧增删改后由主进程主动推送，事件驱动，无任何轮询）
// 200ms 节流：插件如果短时间多次写入只触发一次 UI 局部更新
let _sharedAccountsReloadTimer = null;
window.ipcRenderer.on('shared-accounts-changed', (event, payload) => {
  try {
    const meta = payload && typeof payload === 'object' ? payload : {};
    console.log('[共享数据] 收到 shared-accounts-changed 推送:', meta);
    // 节流合并：连续推送只 reload 一次，避免短时间内重复读盘
    if (_sharedAccountsReloadTimer) return;
    _sharedAccountsReloadTimer = setTimeout(() => {
      _sharedAccountsReloadTimer = null;
      try {
        if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
          AccountManager.loadAccounts();
        } else if (typeof loadAccounts === 'function') {
          loadAccounts();
        }
      } catch (e) {
        console.warn('[共享数据] 被动刷新账号列表失败（忽略）:', e && e.message);
      }
    }, 200);
  } catch (e) {
    console.warn('[共享数据] 处理 shared-accounts-changed 推送异常:', e && e.message);
  }
});

// 注意：维护模式检查由 main.js 中的 versionManager 统一管理
// 此处不再重复检查，只监听 main.js 的通知

// 激活维护模式
function activateMaintenanceMode(maintenanceInfo) {
  if (isMaintenanceModeActive) {
    return; // 已经在维护模式中
  }

  isMaintenanceModeActive = true;
  showMaintenanceModal(maintenanceInfo);

  // 注意：维护模式的恢夏检查由 versionManager 统一管理
  // 不再在此处设置定时器
}

// 退出维护模式
function deactivateMaintenanceMode() {
  if (!isMaintenanceModeActive) {
    return;
  }

  isMaintenanceModeActive = false;

  // 关闭维护模式弹窗
  const modal = document.getElementById('maintenanceModal');
  if (modal) {
    modal.remove();
  }

  // 恢复所有功能
  document.body.style.pointerEvents = 'auto';
  enableAllFunctions();

  showCustomAlert('服务器维护已结束，应用已恢复正常！', 'success');
}

// 退出应用程序
function quitApplication() {
  console.log('🚪 用户请求退出应用...');

  // 设置退出标志，防止 beforeunload 弹出提示
  isQuitting = true;

  // 退出前先移除所有防护机制，避免 beforeunload 阻止退出
  if (isForceUpdateActive) {
    removeForceUpdateProtection();
  }
  if (isMaintenanceModeActive) {
    // 移除维护模式防护
    document.removeEventListener('keydown', preventMaintenanceKeyEvents, true);
    document.removeEventListener('contextmenu', preventMaintenanceEvents, true);
  }

  if (window.ipcRenderer) {
    window.ipcRenderer.send('quit-app');
  } else {
    // 备用方案
    window.close();
  }
}

// 显示 API 无法访问弹窗
function showApiUnavailableModal(errorInfo) {
  const template = document.getElementById('api-unavailable-template');
  if (!template) {
    console.error('未找到 API 无法访问弹窗模板');
    return;
  }

  const clone = template.content.cloneNode(true);
  
  // 设置动态错误信息（使用 textContent 避免 XSS 注入）
  const messageEl = clone.querySelector('#apiUnavailableMessage');
  if (messageEl) {
    messageEl.textContent = errorInfo.message || '无法连接到服务器，请检查网络连接后重启软件';
  }

  document.body.appendChild(clone);

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }

  // 绑定退出按钮事件
  const exitBtn = document.getElementById('apiUnavailableExitBtn');
  if (exitBtn) {
    exitBtn.addEventListener('click', () => {
      quitApplication();
    });
  }

  // 阻止所有交互
  document.body.style.pointerEvents = 'none';
  document.getElementById('apiUnavailableModal').style.pointerEvents = 'auto';

  // 设置强制更新状态
  isForceUpdateActive = true;
  setupForceUpdateProtection();
}

// 重试连接到服务器
async function retryConnection() {
  const retryBtn = document.getElementById('retryConnectionBtn');
  const modal = document.getElementById('apiUnavailableModal');

  if (!retryBtn) return;

  // 禁用按钮并显示加载状态
  retryBtn.disabled = true;
  retryBtn.style.opacity = '0.6';
  retryBtn.style.cursor = 'not-allowed';
  retryBtn.innerHTML = '<i data-lucide="loader" style="width: 16px; height: 16px; animation: spin 1s linear infinite;"></i><span>正在重试...</span>';

  // 添加旋转动画（避免重复创建）
  if (!document.getElementById('spin-animation-style')) {
    const style = document.createElement('style');
    style.id = 'spin-animation-style';
    style.textContent = '@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }';
    document.head.appendChild(style);
  }

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }

  try {
    console.log('🔄 用户手动重试连接到服务器...');

    // 设置 10 秒超时机制
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('请求超时，请检查网络（10秒未响应）')), 10000);
    });

    // 调用版本检查来测试连接，并加入超时竞争
    const result = await Promise.race([
      window.ipcRenderer.invoke('check-for-updates'),
      timeoutPromise
    ]);

    if (result.success) {
      console.log('✅ 重试成功，服务器连接正常');

      // 显示成功提示
      retryBtn.innerHTML = '<i data-lucide="check" style="width: 16px; height: 16px;"></i><span>连接成功！</span>';
      retryBtn.style.background = 'linear-gradient(180deg, #34c759 0%, #28a745 100%)';

      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }

      // 延迟后关闭弹窗并恢复应用
      setTimeout(() => {
        if (modal) {
          modal.remove();
        }

        // 恢复页面交互
        document.body.style.pointerEvents = 'auto';
        isForceUpdateActive = false;

        // 刷新页面数据
        if (typeof refreshAllData === 'function') {
          refreshAllData();
        }

        showCustomAlert('服务器连接已恢复！', 'success');
      }, 1000);

    } else {
      throw new Error(result.error || '连接失败');
    }

  } catch (error) {
    console.error('❌ 重试连接失败:', error);

    // 恢复按钮状态
    retryBtn.disabled = false;
    retryBtn.style.opacity = '1';
    retryBtn.style.cursor = 'pointer';
    retryBtn.innerHTML = '<i data-lucide="refresh-cw" style="width: 16px; height: 16px;"></i><span>重试连接</span>';
    retryBtn.style.background = 'linear-gradient(180deg, #34c759 0%, #28a745 100%)';

    if (typeof lucide !== 'undefined') {
      lucide.createIcons();
    }

    // 显示错误提示
    showCustomAlert('连接失败，请检查网络后再试\n\n错误信息: ' + error.message, 'error');
  }
}

// 带维护模式检测的IPC调用包装器
async function safeIpcInvoke(channel, ...args) {
  // 如果已经在维护模式，阻止大部分操作
  if (isMaintenanceModeActive && !isMaintenanceAllowedOperation(channel)) {
    showCustomAlert('服务器维护中，该功能暂时不可用', 'warning');
    return { success: false, error: '服务器维护中' };
  }

  try {
    const result = await window.ipcRenderer.invoke(channel, ...args);

    // 检查返回结果中是否包含维护模式信息
    if (result && result.error && result.error.includes('维护')) {
      console.log('🔧 API调用检测到维护模式');
      // 立即检查维护状态
      setTimeout(async () => {
        try {
          const maintenanceResult = await window.ipcRenderer.invoke('check-maintenance-mode');
          if (maintenanceResult.success && maintenanceResult.inMaintenance) {
            activateMaintenanceMode({
              enabled: maintenanceResult.maintenanceInfo.enabled,
              message: maintenanceResult.maintenanceInfo.message || '服务器正在维护中，请稍后再试',
              timestamp: new Date().toISOString()
            });
          }
        } catch (error) {
          console.error('维护模式检查失败:', error);
        }
      }, 100);
    }

    return result;
  } catch (error) {
    console.error(`IPC调用失败 (${channel}):`, error);
    throw error;
  }
}

// 判断是否是维护模式下允许的操作
function isMaintenanceAllowedOperation(channel) {
  const allowedOperations = [
    'check-maintenance-mode',
    'exit-maintenance-mode'
  ];
  return allowedOperations.includes(channel);
}

// 设置维护模式拦截器
function setupMaintenanceInterceptors() {
  // 拦截所有按钮点击
  document.addEventListener('click', (event) => {
    if (isMaintenanceModeActive) {
      const target = event.target;

      // 允许维护模式弹窗内的按钮
      if (target.closest('#maintenanceModal')) {
        return;
      }

      // 阻止其他所有按钮点击
      if (target.tagName === 'BUTTON' || target.closest('button')) {
        event.preventDefault();
        event.stopPropagation();
        showCustomAlert('服务器维护中，该功能暂时不可用', 'warning');
        return false;
      }
    }
  }, true);

  // 拦截表单提交
  document.addEventListener('submit', (event) => {
    if (isMaintenanceModeActive) {
      event.preventDefault();
      event.stopPropagation();
      showCustomAlert('服务器维护中，无法提交表单', 'warning');
      return false;
    }
  }, true);

  // 拦截链接点击
  document.addEventListener('click', (event) => {
    if (isMaintenanceModeActive) {
      const target = event.target;
      if (target.tagName === 'A' || target.closest('a')) {
        // 允许维护模式弹窗内的链接
        if (!target.closest('#maintenanceModal')) {
          event.preventDefault();
          event.stopPropagation();
          showCustomAlert('服务器维护中，链接暂时不可用', 'warning');
          return false;
        }
      }
    }
  }, true);
}

// 手动检查版本更新
async function checkForUpdates() {
  const now = Date.now();

  // 检查冷却时间
  if (now - lastVersionCheckTime < versionCheckCooldown) {
    const remainingTime = Math.ceil((versionCheckCooldown - (now - lastVersionCheckTime)) / 1000);
    showCustomAlert(`请等待 ${remainingTime} 秒后再次检查版本`, 'warning');
    return;
  }

  lastVersionCheckTime = now;

  try {
    console.log('🔍 手动检查版本更新...');
    const result = await safeIpcInvoke('check-for-updates');

    if (result.success) {
      // 验证返回的数据完整性
      if (!result.currentVersion || !result.latestVersion) {
        console.error('❌ 版本检测返回数据不完整:', result);
        showCustomAlert('版本检测失败：服务器返回数据异常', 'error');
        return;
      }

      console.log(`✅ 版本检测完成 - 当前: ${result.currentVersion}, 最新: ${result.latestVersion}`);

      if (result.hasUpdate) {
        // 显示红点提示
        const dot = document.getElementById('version-update-dot');
        if (dot) {
          dot.style.display = 'inline-block';
        } else {
          console.warn('[更新检查] 找不到红点元素 #version-update-dot');
        }
        showVersionUpdateModal(result);
      } else {
        // 隐藏红点提示
        const dot = document.getElementById('version-update-dot');
        if (dot) {
          dot.style.display = 'none';
        }
        const viewNews = await showCustomConfirm({
          title: '已是最新版本',
          message: `当前版本 ${result.currentVersion} 已是最新版本`,
          subMessage: false,
          confirmText: '获取资讯',
          type: 'info'
        });
        if (viewNews) {
          const newsUrl = 'https://docs.qq.com/doc/p/6f8a86ef6434514eb1c26bf88ec255ad39c273e2?nlc=1';
          if (typeof shell !== 'undefined' && shell.openExternal) {
            await shell.openExternal(newsUrl);
          } else if (window.ipcRenderer) {
            window.ipcRenderer.invoke('open-external-url', newsUrl);
          } else {
            window.open(newsUrl, '_blank');
          }
        }
      }
    } else {
      console.error('❌ 版本检测失败:', result.error);
      showCustomAlert('检查版本更新失败: ' + (result.error || '未知错误'), 'error');
    }
  } catch (error) {
    console.error('❌ 检查版本更新异常:', error);
    showCustomAlert('检查版本更新失败: ' + error.message, 'error');
  }
}

// 初始化UI函数（已移除多语言支持）
function updateUILanguage() {
  // 重新渲染账号列表
  if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
    AccountManager.loadAccounts();
  }
  if (typeof renderSwitchAccountsGrid === 'function') {
    renderSwitchAccountsGrid();
  }
  if (typeof renderUsedAccountsGrid === 'function') {
    renderUsedAccountsGrid();
  }
}

// 初始化版本号显示
async function initVersionDisplay() {
  try {
    const versionTextEl = document.getElementById('app-version-text');
    const versionContainer = document.getElementById('app-version');

    if (versionTextEl) {
      try {
        const version = await window.ipcRenderer.invoke('get-app-version');
        versionTextEl.textContent = `v${version}`;
      } catch (e) {
        console.error('获取版本号失败:', e);
        versionTextEl.textContent = 'v...';
      }
    }

    // 绑定点击检查更新事件
    if (versionContainer) {
      versionContainer.onclick = () => {
        checkForUpdates();
      };
    }
  } catch (error) {
    console.error('初始化版本号显示失败:', error);
  }
}

// 自动检查更新（如果启用）
let autoCheckUpdateInterval = null;

async function performAutoCheckUpdate() {
  // 检查弹窗是否已经显示，如果已显示则跳过检查
  const modal = document.getElementById('versionUpdateModal');
  if (modal && modal.style.display === 'flex') {
    console.log('⏳ 版本更新弹窗已显示，跳过自动检查更新');
    return;
  }

  // 获取用户设置（关闭时只是不弹出普通更新弹窗，但仍需检测强制更新）
  const autoCheckUpdatesEnabled = currentConfig.autoCheckUpdates !== false;

  try {
    console.log('🔄 执行后台版本检测...');
    const result = await window.ipcRenderer.invoke('check-for-updates');

    if (result.success && result.hasUpdate) {
      console.log(`🆕 检测到版本更新: ${result.currentVersion} -> ${result.latestVersion}`);

      // 显示红点提示（无论设置如何都显示红点）
      const dot = document.getElementById('version-update-dot');
      if (dot) {
        dot.style.display = 'inline-block';
      }

      // 判断是否需要弹出更新弹窗：
      // 1. 强制更新（forceUpdate === true）：始终弹出
      // 2. 版本不支持（isSupported === false）：始终弹出
      // 3. 普通更新：根据用户设置决定是否弹出
      const isForceUpdateRequired = result.forceUpdate === true || result.isSupported === false;

      if (isForceUpdateRequired) {
        console.log('⚠️ 检测到强制更新，无论用户设置如何都弹出更新弹窗');
        showVersionUpdateModal(result);
      } else if (autoCheckUpdatesEnabled) {
        console.log('📢 普通更新，用户已启用自动检查更新，弹出更新弹窗');
        showVersionUpdateModal(result);
      } else {
        console.log('🔇 普通更新，用户已禁用自动检查更新弹窗，仅显示红点提示');
      }
    } else {
      // 隐藏红点提示
      const dot = document.getElementById('version-update-dot');
      if (dot) {
        dot.style.display = 'none';
      }
    }
  } catch (error) {
    console.error('后台版本检测失败:', error);
  }
}

function startAutoCheckUpdate() {
  // 清除之前的定时器
  if (autoCheckUpdateInterval) {
    clearInterval(autoCheckUpdateInterval);
    autoCheckUpdateInterval = null;
  }

  // 无论用户设置如何，都启动后台版本检测
  // 用户设置只控制是否弹出普通更新弹窗，强制更新始终弹出
  console.log('✅ 启动后台版本检测（用户自动检查更新设置:', currentConfig.autoCheckUpdates !== false ? '开启' : '关闭', '）');

  // 立即检查一次
  performAutoCheckUpdate();

  // 每24小时检查一次
  autoCheckUpdateInterval = setInterval(() => {
    performAutoCheckUpdate();
  }, 24 * 60 * 60 * 1000);
}

function stopAutoCheckUpdate() {
  if (autoCheckUpdateInterval) {
    clearInterval(autoCheckUpdateInterval);
    autoCheckUpdateInterval = null;
    console.log('⏹️ 已停止自动检查更新');
  }
}

// 页面加载完成后初始化
window.addEventListener('DOMContentLoaded', () => {
  updateUILanguage();

  // 初始化版本号显示
  initVersionDisplay();

  // 注意：自动检查更新将在配置加载完成后启动（在 init() 函数中）
  // 这里不再调用 startAutoCheckUpdate()，避免在配置加载前使用默认值

  // 添加全局按钮点击拦截器
  setupMaintenanceInterceptors();

  // 确保所有弹窗初始状态为隐藏
  const modals = ['addAccountModal', 'importAccountModal', 'exportAccountModal'];
  modals.forEach(modalId => {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove('active');
    }
  });

  // 监听版本更新通知
  window.ipcRenderer.on('version-update-required', (event, versionInfo) => {
    showVersionUpdateModal(versionInfo);
  });

  // 初始化全局防护机制（用于检测强制更新状态）
  initializeGlobalProtection();

  // 监听主进程发送的强制更新警告
  window.ipcRenderer.on('show-force-update-warning', () => {
    if (isForceUpdateActive) {
      showCustomAlert('当前版本已停止支持，无法刷新页面。\n\n请点击“立即更新”按钮下载最新版本。', 'warning');

      // 确保强制更新弹窗显示
      const modal = document.getElementById('versionUpdateModal');
      if (modal) {
        modal.style.display = 'flex';
        modal.focus();
      }
    }
  });

  // 页面刷新时自动检测版本更新
  setTimeout(() => {
    checkForUpdatesOnRefresh();
  }, 2000); // 延迟2秒执行，避免影响页面加载速度

  // 配置页面：为邮箱域名输入框绑定回车添加事件
  try {
    const domainInput = document.getElementById('newDomain');
    if (domainInput) {
      domainInput.addEventListener('keydown', (event) => {
        // Shift+Enter 换行，直接返回
        if (event.key === 'Enter' && event.shiftKey) {
          return;
        }

        // 单独 Enter：阻止默认换行，触发添加域名
        if (event.key === 'Enter') {
          event.preventDefault();
          addDomain();
        }
      });
    }
  } catch (e) { }
});

// 显示版本更新弹窗
function showVersionUpdateModal(versionInfo) {
  // 检查弹窗是否已经显示，防止重复弹出
  const modal = document.getElementById('versionUpdateModal');
  if (modal && modal.style.display === 'flex') {
    console.log('⚠️ 版本更新弹窗已显示，跳过重复显示');
    return;
  }

  // 验证版本信息的完整性
  if (!versionInfo) {
    console.error('❌ 版本信息为空，无法显示更新弹窗');
    return;
  }

  if (!versionInfo.currentVersion || !versionInfo.latestVersion) {
    console.error('❌ 版本信息不完整，无法显示更新弹窗:', versionInfo);
    return;
  }

  // 验证版本号格式（防止异常版本号如 999.0.0）
  const versionPattern = /^(\d+)\.(\d+)\.(\d+)$/;
  if (!versionPattern.test(versionInfo.latestVersion)) {
    console.error('❌ 最新版本号格式异常:', versionInfo.latestVersion);
    return;
  }

  // 检查版本号是否合理（每部分不超过100）
  const versionParts = versionInfo.latestVersion.split('.').map(Number);
  if (versionParts.some(part => part > 100)) {
    console.error('❌ 版本号数值异常:', versionInfo.latestVersion);
    return;
  }

  versionUpdateInfo = versionInfo;

  // 重新获取 modal 元素（之前已检查过，这里直接使用）
  const title = document.getElementById('versionUpdateTitle');
  const content = document.getElementById('versionUpdateContent');
  const currentVersion = document.getElementById('currentVersionDisplay');
  const latestVersion = document.getElementById('latestVersionDisplay');
  const downloadBtn = document.getElementById('versionDownloadBtn');
  const closeBtn = document.getElementById('versionCloseBtn');
  const notice = document.getElementById('versionNotice');

  if (!modal) return;

  console.log('✅ 显示版本更新弹窗:', versionInfo);

  // 设置标题（图标在 HTML 中已定义，这里只设置文本）
  if (versionInfo.forceUpdate) {
    title.textContent = '强制更新';
  } else {
    title.textContent = '发现新版本';
  }

  // 设置更新内容，支持换行显示
  let updateMessage = '';
  // 优先使用 releaseNotes（API 返回的更新说明）
  if (versionInfo.releaseNotes) {
    updateMessage = versionInfo.releaseNotes;
  } else if (versionInfo.updateMessage) {
    if (typeof versionInfo.updateMessage === 'string') {
      updateMessage = versionInfo.updateMessage;
    } else if (versionInfo.updateMessage.content) {
      updateMessage = versionInfo.updateMessage.content;
    } else {
      // 如果updateMessage是对象，尝试格式化显示
      updateMessage = formatUpdateMessage(versionInfo.updateMessage);
    }
  } else {
    updateMessage = versionInfo.forceUpdate
      ? '当前版本已不再支持，请立即下载最新版本以继续使用。'
      : '发现新版本，建议您更新以获得更好的体验和新功能。';
  }

  // 支持换行显示（先转义防 XSS，再将 \n 转换为 &lt;br&gt;）
  if (updateMessage.includes('\n')) {
    content.innerHTML = escapeHtmlRenderer(updateMessage).replace(/\n/g, '<br>');
  } else {
    content.textContent = updateMessage;
  }

  // 设置版本信息
  if (versionInfo.currentVersion) {
    currentVersion.textContent = versionInfo.currentVersion;
  }
  if (versionInfo.latestVersion) {
    latestVersion.textContent = versionInfo.latestVersion;
  }

  // 设置下载按钮文本和关闭按钮显示
  if (versionInfo.forceUpdate) {
    downloadBtn.innerHTML = '<i data-lucide="alert-triangle" style="width: 16px; height: 16px; margin-right: 8px;"></i>立即更新（必需）';
    // 强制更新时，将关闭按钮改为退出程序按钮
    if (closeBtn) {
      resetButtonWithHandler(closeBtn, '退出程序', quitApplication, 'btn btn-secondary');
    }
  } else {
    downloadBtn.innerHTML = '<i data-lucide="download" style="width: 16px; height: 16px; margin-right: 8px;"></i>立即下载最新版本';
    // 非强制更新时，检查是否支持当前版本（维护模式）
    if (versionInfo.isSupported === false) {
      // 维护模式：当前版本不再支持，显示退出程序按钮
      if (closeBtn) {
        resetButtonWithHandler(closeBtn, '退出程序', quitApplication, 'btn btn-secondary');
      }
    } else {
      // 正常非强制更新：显示稍后更新按钮
      if (closeBtn) {
        resetButtonWithHandler(closeBtn, '稍后更新', closeVersionUpdateModal, 'btn btn-secondary');
      }
    }
  }

  // 设置提示信息（图标在 HTML 中已定义，这里只设置文本）
  if (versionInfo.forceUpdate) {
    notice.textContent = '当前版本已停止支持，请立即更新或退出程序';
    notice.parentElement.style.background = '#ffebee';
    notice.parentElement.style.borderColor = '#f44336';
    notice.style.color = '#d32f2f';
  } else if (versionInfo.isSupported === false) {
    // 维护模式：非强制更新但版本不再支持
    notice.textContent = '当前版本已进入维护模式，请立即更新或退出程序';
    notice.parentElement.style.background = '#fff3e0';
    notice.parentElement.style.borderColor = '#ff9800';
    notice.style.color = '#e65100';
  } else {
    // 正常非强制更新
    notice.textContent = '为了确保最佳体验和安全性，强烈建议及时更新到最新版本';
    notice.parentElement.style.background = '#fff8e1';
    notice.parentElement.style.borderColor = '#ffcc02';
    notice.style.color = '#f57c00';
  }

  // 显示弹窗（不可关闭）
  modal.style.display = 'flex';

  // 确保弹窗和按钮可以接收点击事件
  modal.style.pointerEvents = 'auto';
  const modalDialog = modal.querySelector('.modal-dialog');
  if (modalDialog) {
    modalDialog.style.pointerEvents = 'auto';
  }

  // 如果是强制更新或维护模式，设置防护机制
  if (versionInfo.forceUpdate || versionInfo.isSupported === false) {
    isForceUpdateActive = true;
    setupForceUpdateProtection();

    // 通知主进程启用强制更新防护
    window.ipcRenderer.send('set-force-update-status', true);

    // 阻止其他区域的交互，但保持弹窗可点击
    document.body.style.pointerEvents = 'none';
    modal.style.pointerEvents = 'auto';
  }

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// 格式化更新消息
function formatUpdateMessage(updateMessage) {
  if (typeof updateMessage === 'string') {
    return updateMessage;
  }

  let formatted = '';

  if (updateMessage.title) {
    formatted += `${updateMessage.title}\n\n`;
  }

  if (updateMessage.features && updateMessage.features.length > 0) {
    formatted += '✨ 新功能:\n';
    updateMessage.features.forEach(feature => {
      formatted += `• ${feature}\n`;
    });
    formatted += '\n';
  }

  if (updateMessage.fixes && updateMessage.fixes.length > 0) {
    formatted += '🐛 修复:\n';
    updateMessage.fixes.forEach(fix => {
      formatted += `• ${fix}\n`;
    });
    formatted += '\n';
  }

  if (updateMessage.improvements && updateMessage.improvements.length > 0) {
    formatted += '⚡ 改进:\n';
    updateMessage.improvements.forEach(improvement => {
      formatted += `• ${improvement}\n`;
    });
    formatted += '\n';
  }

  if (updateMessage.notes) {
    formatted += `📝 说明:\n${updateMessage.notes}`;
  }

  return formatted.trim() || '发现新版本，建议您更新以获得更好的体验。';
}

// 显示维护模式弹窗
function showMaintenanceModal(maintenanceInfo) {
  console.log('显示维护模式弹窗:', maintenanceInfo);

  // 创建维护模式模态框
  const existingModal = document.getElementById('maintenanceModal');
  if (existingModal) {
    existingModal.remove();
  }

  const modalHTML = `
    <div id="maintenanceModal" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.8); display: flex; align-items: center; justify-content: center; z-index: 10000; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
      <div style="background: white; border-radius: 16px; padding: 40px; max-width: 500px; text-align: center; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3);">
        <div style="margin-bottom: 24px;">
          <i data-lucide="wrench" style="width: 64px; height: 64px; color: #ff9500; animation: pulse 2s infinite;"></i>
        </div>
        <h2 style="margin: 0 0 16px 0; font-size: 24px; color: #1d1d1f; font-weight: 600;">服务器维护中</h2>
        <p style="color: #86868b; margin: 0 0 24px 0; font-size: 16px; line-height: 1.6;">
          ${escapeHtmlRenderer(maintenanceInfo.message) || '服务器正在维护中，请稍后再试'}
        </p>
        <div style="background: #fff3e0; border: 1px solid #ff9800; border-radius: 8px; padding: 16px; margin-bottom: 24px; display: flex; align-items: center; gap: 12px;">
          <i data-lucide="clock" style="width: 20px; height: 20px; color: #ff9800; flex-shrink: 0;"></i>
          <p style="margin: 0; color: #e65100; font-size: 14px; text-align: left;">
            检测时间: ${new Date(maintenanceInfo.timestamp || Date.now()).toLocaleString('zh-CN')}
          </p>
        </div>
        <div style="display: flex; gap: 12px; justify-content: center;">
          <button id="maintenanceRetryBtn" style="background: linear-gradient(180deg, #34c759 0%, #2ea44f 100%); color: white; border: none; padding: 12px 24px; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; transition: all 0.2s; box-shadow: 0 2px 8px rgba(52, 199, 89, 0.3); display: flex; align-items: center; gap: 8px;">
            <i data-lucide="refresh-cw" style="width: 16px; height: 16px;"></i>
            <span>重新检查</span>
          </button>
          <button id="maintenanceExitBtn" style="background: linear-gradient(180deg, #ff3b30 0%, #d32f2f 100%); color: white; border: none; padding: 12px 24px; border-radius: 8px; font-size: 14px; font-weight: 600; cursor: pointer; transition: all 0.2s; box-shadow: 0 2px 8px rgba(255, 59, 48, 0.3); display: flex; align-items: center; gap: 8px;">
            <i data-lucide="x-circle" style="width: 16px; height: 16px;"></i>
            <span>退出应用</span>
          </button>
        </div>
      </div>
    </div>
    <style>
      @keyframes pulse {
        0%, 100% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.1); opacity: 0.8; }
      }
    </style>
  `;

  document.body.insertAdjacentHTML('beforeend', modalHTML);

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }

  // 绑定重新检查按钮
  const retryButton = document.getElementById('maintenanceRetryBtn');
  if (retryButton) {
    retryButton.addEventListener('click', async () => {
      retryButton.disabled = true;
      retryButton.innerHTML = '<i data-lucide="loader-2" style="width: 16px; height: 16px; animation: spin 1s linear infinite;"></i><span>检查中...</span>';
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }

      // 注意：维护模式检查已由 versionManager 统一管理
      // 这里暂时不做检查，等待 versionManager 的通知
      setTimeout(() => {
        retryButton.disabled = false;
        retryButton.innerHTML = '<i data-lucide="refresh-cw" style="width: 16px; height: 16px;"></i><span>重新检查</span>';
        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }
        showCustomAlert('请等待系统自动检测维护模式恢复', 'info');
      }, 2000);
    });
  }

  // 绑定退出按钮
  const exitButton = document.getElementById('maintenanceExitBtn');
  if (exitButton) {
    exitButton.addEventListener('click', async () => {
      const confirmed = await showCustomConfirm({
        title: '退出应用',
        message: '确定要退出应用吗？',
        subMessage: false,
        confirmText: '退出',
        type: 'warning'
      });
      if (confirmed) quitApplication();
    });
  }

  // 阻止所有其他交互
  document.body.style.pointerEvents = 'none';
  document.getElementById('maintenanceModal').style.pointerEvents = 'auto';

  // 禁用所有功能按钮
  disableAllFunctions();
}

// 禁用所有功能按钮
function disableAllFunctions() {
  // 禁用所有按钮
  const buttons = document.querySelectorAll('button:not(#maintenanceModal button)');
  buttons.forEach(button => {
    button.disabled = true;
    button.style.opacity = '0.5';
    button.style.cursor = 'not-allowed';
  });

  // 禁用所有输入框
  const inputs = document.querySelectorAll('input, select, textarea');
  inputs.forEach(input => {
    input.disabled = true;
    input.style.opacity = '0.5';
  });

  // 禁用所有链接
  const links = document.querySelectorAll('a');
  links.forEach(link => {
    link.style.pointerEvents = 'none';
    link.style.opacity = '0.5';
  });

  // 阻止键盘快捷键（如F5刷新）
  document.addEventListener('keydown', preventMaintenanceKeyEvents, true);

  // 阻止右键菜单
  document.addEventListener('contextmenu', preventMaintenanceEvents, true);

  // 添加维护模式遮罩到主要内容区域
  const mainContent = document.querySelector('.container') || document.body;
  if (mainContent && !document.getElementById('maintenanceOverlay')) {
    const overlay = document.createElement('div');
    overlay.id = 'maintenanceOverlay';
    overlay.style.cssText = `
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background: rgba(255, 255, 255, 0.9);
      z-index: 9998;
      display: flex;
      justify-content: center;
      align-items: center;
      font-size: 18px;
      color: #666;
      pointer-events: none;
    `;
    overlay.innerHTML = `
      <div style="text-align: center;">
        <i data-lucide="wrench" style="width: 48px; height: 48px; color: #ff9500; margin-bottom: 10px;"></i>
        <div>服务器维护中，功能暂时不可用</div>
      </div>
    `;

    document.body.appendChild(overlay);
  }
}

// 阻止维护模式下的键盘事件
function preventMaintenanceKeyEvents(event) {
  // 阻止刷新快捷键
  if (event.key === 'F5' || (event.ctrlKey && event.key === 'r') || (event.metaKey && event.key === 'r')) {
    event.preventDefault();
    event.stopPropagation();
    showCustomAlert('服务器维护中，无法刷新页面', 'warning');
    return false;
  }

  // 阻止开发者工具
  if (event.key === 'F12' || (event.ctrlKey && event.shiftKey && event.key === 'I')) {
    event.preventDefault();
    event.stopPropagation();
    return false;
  }
}

// 阻止维护模式下的其他事件
function preventMaintenanceEvents(event) {
  event.preventDefault();
  event.stopPropagation();
  return false;
}

// 恢复所有功能按钮
function enableAllFunctions() {
  // 恢复所有按钮
  const buttons = document.querySelectorAll('button');
  buttons.forEach(button => {
    button.disabled = false;
    button.style.opacity = '1';
    button.style.cursor = 'pointer';
  });

  // 恢复所有输入框
  const inputs = document.querySelectorAll('input, select, textarea');
  inputs.forEach(input => {
    input.disabled = false;
    input.style.opacity = '1';
  });

  // 恢复所有链接
  const links = document.querySelectorAll('a');
  links.forEach(link => {
    link.style.pointerEvents = 'auto';
    link.style.opacity = '1';
  });

  // 移除事件监听器
  document.removeEventListener('keydown', preventMaintenanceKeyEvents, true);
  document.removeEventListener('contextmenu', preventMaintenanceEvents, true);

  // 移除维护模式遮罩
  const overlay = document.getElementById('maintenanceOverlay');
  if (overlay) {
    overlay.remove();
  }
}

// 当前下载状态
let currentDownloadUrl = null;
let downloadCancelled = false;
let currentInstallerPath = null; // 当前安装程序路径

// 打开下载链接 - 优先使用内部下载
async function openDownloadUrl() {
  try {
    // 优先使用版本更新信息中的下载链接
    let downloadUrl = null;

    if (versionUpdateInfo) {
      // 根据当前系统选择对应的下载链接
      const osType = navigator.platform.toLowerCase();
      if (osType.includes('win')) {
        downloadUrl = versionUpdateInfo.downloadUrlWindows || versionUpdateInfo.downloadUrl;
      } else if (osType.includes('mac')) {
        downloadUrl = versionUpdateInfo.downloadUrlMac || versionUpdateInfo.downloadUrl;
      } else {
        downloadUrl = versionUpdateInfo.downloadUrl;
      }
    }

    if (downloadUrl) {
      console.log(`[下载] 开始下载，优先使用内部下载: ${downloadUrl}`);
      currentDownloadUrl = downloadUrl;
      downloadCancelled = false;

      // 显示下载进度弹窗
      showDownloadUpdateProgressModal();

      // 尝试使用内部下载
      try {
        const result = await window.ipcRenderer.invoke('download-update-file', downloadUrl);

        if (downloadCancelled) {
          console.log('[下载] 用户取消了下载');
          return;
        }

        if (result.success) {
          console.log('[下载] 内部下载成功:', result.filePath);
          // 保存安装程序路径
          currentInstallerPath = result.filePath;
          // 更新进度弹窗显示成功
          updateDownloadProgress(100, '下载完成！', true);

          // 关闭进度弹窗
          closeDownloadUpdateProgressModal();
          // 关闭版本更新弹窗
          closeVersionUpdateModal();

          // 显示安装确认弹窗，让用户确认后再启动安装程序
          showInstallConfirmModal(result.filePath);
        } else {
          console.warn('[下载] 内部下载失败，切换到浏览器下载:', result.error);
          // 显示错误信息
          showDownloadUpdateError(result.error);
          // 显示浏览器下载按钮
          const openBrowserBtn = document.getElementById('downloadUpdateOpenBrowserBtn');
          if (openBrowserBtn) {
            openBrowserBtn.style.display = 'inline-block';
          }
        }
      } catch (error) {
        console.error('[下载] 内部下载异常:', error);
        // 显示错误信息
        showDownloadUpdateError(error.message);
        // 显示浏览器下载按钮
        const openBrowserBtn = document.getElementById('downloadUpdateOpenBrowserBtn');
        if (openBrowserBtn) {
          openBrowserBtn.style.display = 'inline-block';
        }
      }
    } else {
      // 如果没有下载链接，显示提示对话框
      const modalHTML = `
        <div id="downloadChoiceModal" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.6); display: flex; align-items: center; justify-content: center; z-index: 10001; pointer-events: auto;">
          <div style="background: white; border-radius: 16px; padding: 32px; max-width: 450px; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.3); pointer-events: auto;">
            <h2 style="margin: 0 0 24px 0; font-size: 20px; text-align: center;">获取最新版本</h2>
            <div style="color: #666; text-align: center; margin-bottom: 24px;">
              <p>暂无可用下载链接，请联系管理员获取最新版本</p>
            </div>
            <button onclick="closeDownloadChoice()" style="width: 100%; background: #f5f5f7; color: #1d1d1f; border: none; padding: 12px; border-radius: 8px; font-size: 14px; cursor: pointer; pointer-events: auto;">
              关闭
            </button>
          </div>
        </div>
      `;

      document.body.insertAdjacentHTML('beforeend', modalHTML);

      // 确保弹窗可以接收点击事件
      const modal = document.getElementById('downloadChoiceModal');
      if (modal) {
        modal.style.pointerEvents = 'auto';
      }

      // 初始化图标
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    }
  } catch (error) {
    console.error('[下载] 打开下载链接异常:', error);
    showCustomAlert('打开下载链接失败: ' + error.message, 'error');
  }
}

// 已移除 openGithubReleases 和 openQQGroup 函数

// 关闭下载选择对话框
function closeDownloadChoice() {
  const modal = document.getElementById('downloadChoiceModal');
  if (modal) {
    modal.remove();
  }
}

// 显示下载进度弹窗
function showDownloadUpdateProgressModal() {
  const modal = document.getElementById('downloadUpdateProgressModal');
  if (!modal) return;

  // 重置状态
  const progressFill = document.getElementById('downloadUpdateProgressFill');
  const progressText = document.getElementById('downloadUpdateProgressText');
  const statusText = document.getElementById('downloadUpdateStatus');
  const sizeText = document.getElementById('downloadUpdateSize');
  const errorDiv = document.getElementById('downloadUpdateError');
  const cancelBtn = document.getElementById('downloadUpdateCancelBtn');
  const openBrowserBtn = document.getElementById('downloadUpdateOpenBrowserBtn');
  const closeBtn = document.getElementById('downloadUpdateCloseBtn');
  const closeBtnFooter = document.getElementById('downloadUpdateCloseBtnFooter');

  if (progressFill) progressFill.style.width = '0%';
  if (progressText) progressText.textContent = '0%';
  if (statusText) statusText.textContent = '正在下载...';
  if (sizeText) sizeText.textContent = '-';
  if (errorDiv) errorDiv.style.display = 'none';
  if (cancelBtn) cancelBtn.style.display = 'inline-block';
  if (openBrowserBtn) openBrowserBtn.style.display = 'none';
  if (closeBtn) closeBtn.style.display = 'none';
  if (closeBtnFooter) closeBtnFooter.style.display = 'none';

  modal.style.display = 'flex';

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// 更新下载进度
function updateDownloadProgress(percent, status, isComplete = false, progressData = null) {
  const progressFill = document.getElementById('downloadUpdateProgressFill');
  const progressText = document.getElementById('downloadUpdateProgressText');
  const statusText = document.getElementById('downloadUpdateStatus');
  const sizeText = document.getElementById('downloadUpdateSize');
  const cancelBtn = document.getElementById('downloadUpdateCancelBtn');
  const closeBtnFooter = document.getElementById('downloadUpdateCloseBtnFooter');

  if (progressFill) {
    progressFill.style.width = `${Math.min(percent, 100)}%`;
  }

  if (progressText) {
    progressText.textContent = `${percent}%`;
  }

  if (statusText) {
    statusText.textContent = status;
  }

  if (sizeText && progressData) {
    const loadedMB = (progressData.loaded / 1024 / 1024).toFixed(2);
    const totalMB = progressData.total > 0 ? (progressData.total / 1024 / 1024).toFixed(2) : '?';
    sizeText.textContent = `${loadedMB} MB / ${totalMB} MB`;
  }

  if (isComplete) {
    if (cancelBtn) cancelBtn.style.display = 'none';
    if (closeBtnFooter) closeBtnFooter.style.display = 'inline-block';
  }
}

// 显示下载错误
function showDownloadUpdateError(errorMessage) {
  const errorDiv = document.getElementById('downloadUpdateError');
  const errorMessageEl = document.getElementById('downloadUpdateErrorMessage');
  const statusText = document.getElementById('downloadUpdateStatus');

  if (errorDiv) errorDiv.style.display = 'block';
  if (errorMessageEl) errorMessageEl.textContent = errorMessage || '下载失败，请稍后重试';
  if (statusText) statusText.textContent = '下载失败';

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// 显示软件正在运行的警告
function showDownloadAppRunningWarning() {
  const errorDiv = document.getElementById('downloadUpdateError');
  const errorMessageEl = document.getElementById('downloadUpdateErrorMessage');
  const statusText = document.getElementById('downloadUpdateStatus');
  const openBrowserBtn = document.getElementById('downloadUpdateOpenBrowserBtn');
  const closeBtnFooter = document.getElementById('downloadUpdateCloseBtnFooter');
  const cancelBtn = document.getElementById('downloadUpdateCancelBtn');

  if (errorDiv) {
    errorDiv.style.display = 'block';
    errorDiv.style.background = '#fff3cd';
    errorDiv.style.borderColor = '#ffc107';
  }
  if (errorMessageEl) {
    errorMessageEl.innerHTML = '软件正在运行中，无法启动安装程序。<br>请先完全关闭软件（包括所有窗口），然后点击"重试安装"按钮继续安装。';
    errorMessageEl.style.color = '#856404';
  }
  if (statusText) {
    statusText.textContent = '需要关闭软件';
  }

  // 隐藏取消按钮，显示重试按钮（使用浏览器下载按钮的位置作为重试按钮）
  if (cancelBtn) cancelBtn.style.display = 'none';
  if (openBrowserBtn) {
    openBrowserBtn.textContent = '重试安装';
    openBrowserBtn.style.display = 'inline-block';
    // 移除旧的事件监听器并添加新的
    const newBtn = openBrowserBtn.cloneNode(true);
    openBrowserBtn.parentNode.replaceChild(newBtn, openBrowserBtn);
    newBtn.onclick = retryRunInstaller;
  }
  if (closeBtnFooter) closeBtnFooter.style.display = 'inline-block';

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// 重试运行安装程序
async function retryRunInstaller() {
  if (!currentInstallerPath) {
    showCustomAlert('安装程序路径未找到，请重新下载', 'error');
    return;
  }

  try {
    updateDownloadProgress(100, '正在启动安装程序...', false);

    const runResult = await window.ipcRenderer.invoke('run-installer', currentInstallerPath);

    if (runResult.success) {
      // 安装程序已启动
      console.log('[安装] 安装程序已启动');
      updateDownloadProgress(100, '安装程序已启动，请按照提示完成安装', true);
      showCustomAlert('安装程序已启动，请按照提示完成安装。', 'success');
      // 关闭更新弹窗
      closeVersionUpdateModal();
      // 隐藏红点提示
      const dot = document.getElementById('version-update-dot');
      if (dot) {
        dot.style.display = 'none';
      }
      // 延迟关闭进度弹窗
      setTimeout(() => {
        closeDownloadUpdateProgressModal();
      }, 3000);
    } else {
      // 运行失败，显示详细解决方案
      let errorTitle = runResult.error || '启动安装程序失败';
      let errorMessage = runResult.solution || '请尝试手动运行安装包';

      if (runResult.installerPath) {
        errorMessage += '\n\n📁 安装包位置:\n' + runResult.installerPath;
      }

      showDownloadUpdateError(errorTitle);
      showCustomAlert(`${errorTitle}\n\n${errorMessage}`, 'warning', [
        {
          text: '打开下载文件夹',
          action: async () => {
            try {
              await window.ipcRenderer.invoke('open-folder-in-explorer', currentInstallerPath);
            } catch (e) {
              console.error('打开文件夹失败:', e);
            }
          }
        },
        { text: '知道了', action: null }
      ]);
    }
  } catch (runError) {
    console.error('[安装] 运行安装程序异常:', runError);
    showDownloadUpdateError(`启动安装程序失败: ${runError.message}`);
    showCustomAlert(`启动安装程序时发生错误\n\n错误信息: ${runError.message}\n\n请手动打开下载文件夹，右键点击安装包选择"以管理员身份运行"`, 'error', [
      {
        text: '打开下载文件夹',
        action: async () => {
          try {
            await window.ipcRenderer.invoke('open-folder-in-explorer', currentInstallerPath);
          } catch (e) {
            console.error('打开文件夹失败:', e);
          }
        }
      },
      { text: '知道了', action: null }
    ]);
  }
}

// 关闭下载进度弹窗
function closeDownloadUpdateProgressModal() {
  const modal = document.getElementById('downloadUpdateProgressModal');
  if (modal) {
    modal.style.display = 'none';
  }
  currentDownloadUrl = null;
  downloadCancelled = false;
  // 注意：不清除 currentInstallerPath，因为安装确认弹窗需要用到

  // 重置浏览器下载按钮文本
  const openBrowserBtn = document.getElementById('downloadUpdateOpenBrowserBtn');
  if (openBrowserBtn) {
    openBrowserBtn.textContent = '在浏览器中下载';
    openBrowserBtn.onclick = openDownloadInBrowser;
  }
}

// 显示安装确认弹窗
function showInstallConfirmModal(installerPath) {
  // 移除已存在的弹窗
  const existingModal = document.getElementById('installConfirmModal');
  if (existingModal) {
    existingModal.remove();
  }

  // 从路径中提取文件名
  const fileName = installerPath.split(/[\\/]/).pop();
  // 获取文件夹路径
  const folderPath = installerPath.substring(0, installerPath.lastIndexOf('\\') + 1) || installerPath.substring(0, installerPath.lastIndexOf('/') + 1);

  const modalHTML = `
    <div id="installConfirmModal" style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0, 0, 0, 0.6); display: flex; align-items: center; justify-content: center; z-index: 10002; pointer-events: auto;">
      <div style="background: linear-gradient(135deg, rgba(255,255,255,0.95) 0%, rgba(245,245,250,0.95) 100%); border-radius: 20px; padding: 32px; max-width: 500px; width: 90%; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3); pointer-events: auto;">
        <div style="text-align: center; margin-bottom: 24px;">
          <div style="width: 64px; height: 64px; background: linear-gradient(135deg, #34c759 0%, #28a745 100%); border-radius: 50%; display: flex; align-items: center; justify-content: center; margin: 0 auto 16px;">
            <i data-lucide="download" style="width: 32px; height: 32px; color: white;"></i>
          </div>
          <h2 style="margin: 0 0 8px 0; font-size: 22px; color: #1d1d1f; font-weight: 600;">下载完成 ✓</h2>
          <p style="color: #6e6e73; margin: 0; font-size: 14px;">安装包已保存到您的下载文件夹</p>
        </div>
        
        <div style="background: rgba(52, 199, 89, 0.1); border: 1px solid rgba(52, 199, 89, 0.3); border-radius: 12px; padding: 16px; margin-bottom: 20px;">
          <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 8px;">
            <i data-lucide="file" style="width: 18px; height: 18px; color: #34c759; flex-shrink: 0;"></i>
            <span style="font-weight: 600; color: #1d1d1f; font-size: 14px; word-break: break-all;">${fileName}</span>
          </div>
          <div style="display: flex; align-items: flex-start; gap: 10px;">
            <i data-lucide="folder" style="width: 18px; height: 18px; color: #8e8e93; flex-shrink: 0; margin-top: 2px;"></i>
            <span style="color: #6e6e73; font-size: 12px; word-break: break-all;">${folderPath}</span>
          </div>
        </div>
        
        <div style="background: #fff3cd; border: 1px solid #ffc107; border-radius: 12px; padding: 14px; margin-bottom: 24px;">
          <div style="display: flex; align-items: flex-start; gap: 10px;">
            <i data-lucide="alert-triangle" style="width: 20px; height: 20px; color: #856404; flex-shrink: 0; margin-top: 2px;"></i>
            <div>
              <p style="margin: 0 0 4px 0; color: #856404; font-weight: 600; font-size: 13px;">安装提示</p>
              <p style="margin: 0; color: #856404; font-size: 12px; line-height: 1.5;">点击"立即安装"后，当前软件将自动关闭以便安装程序覆盖更新。请放心，这是正常流程。</p>
            </div>
          </div>
        </div>
        
        <div style="display: flex; gap: 12px;">
          <button id="installConfirmOpenFolderBtn" style="flex: 1; background: #f5f5f7; color: #1d1d1f; border: none; padding: 14px; border-radius: 12px; font-size: 14px; font-weight: 600; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; transition: all 0.2s;">
            <i data-lucide="folder-open" style="width: 18px; height: 18px;"></i>
            打开文件夹
          </button>
          <button id="installConfirmInstallBtn" style="flex: 1.2; background: linear-gradient(135deg, #34c759 0%, #28a745 100%); color: white; border: none; padding: 14px; border-radius: 12px; font-size: 14px; font-weight: 600; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px; box-shadow: 0 4px 12px rgba(52, 199, 89, 0.3); transition: all 0.2s;">
            <i data-lucide="play" style="width: 18px; height: 18px;"></i>
            立即安装
          </button>
        </div>
        
        <button id="installConfirmCancelBtn" style="width: 100%; background: transparent; color: #8e8e93; border: none; padding: 12px; margin-top: 12px; font-size: 13px; cursor: pointer; transition: color 0.2s;">
          稍后手动安装
        </button>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML('beforeend', modalHTML);

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }

  // 绑定按钮事件
  const openFolderBtn = document.getElementById('installConfirmOpenFolderBtn');
  const installBtn = document.getElementById('installConfirmInstallBtn');
  const cancelBtn = document.getElementById('installConfirmCancelBtn');

  // 打开文件夹
  if (openFolderBtn) {
    openFolderBtn.onclick = async () => {
      try {
        await window.ipcRenderer.invoke('open-folder-in-explorer', installerPath);
      } catch (err) {
        console.error('打开文件夹失败:', err);
      }
    };
  }

  // 立即安装
  if (installBtn) {
    installBtn.onclick = async () => {
      try {
        installBtn.disabled = true;
        installBtn.innerHTML = '<i data-lucide="loader-2" style="width: 18px; height: 18px; animation: spin 1s linear infinite;"></i> 正在启动...';
        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }

        const runResult = await window.ipcRenderer.invoke('run-installer', installerPath);

        if (runResult.success) {
          // 安装程序已启动，关闭弹窗
          closeInstallConfirmModal();
          // 隐藏更新红点
          const dot = document.getElementById('version-update-dot');
          if (dot) {
            dot.style.display = 'none';
          }

          // 关键：主程序主动退出，给安装程序让路
          // 延迟 2 秒后退出，确保安装程序已完全启动
          setTimeout(async () => {
            console.log('[安装] 安装程序已启动，主程序即将退出...');
            try {
              await window.ipcRenderer.invoke('quit-app');
            } catch (e) {
              // 如果 quit-app 失败，尝试备用方法
              window.close();
            }
          }, 2000);
        } else {
          // 启动失败，显示详细的解决方案
          installBtn.disabled = false;
          installBtn.innerHTML = '<i data-lucide="play" style="width: 18px; height: 18px;"></i> 立即安装';
          if (typeof lucide !== 'undefined') {
            lucide.createIcons();
          }

          // 构建详细的错误提示
          let errorTitle = runResult.error || '启动安装程序失败';
          let errorMessage = '';

          if (runResult.solution) {
            errorMessage = runResult.solution;
          } else {
            errorMessage = '请尝试手动运行安装包';
          }

          // 如果有安装包路径，显示出来
          if (runResult.installerPath) {
            errorMessage += '\n\n📁 安装包位置:\n' + runResult.installerPath;
          }

          showCustomAlert(`${errorTitle}\n\n${errorMessage}`, 'warning', [
            {
              text: '打开下载文件夹',
              action: async () => {
                try {
                  await window.ipcRenderer.invoke('open-folder-in-explorer', installerPath);
                } catch (e) {
                  console.error('打开文件夹失败:', e);
                }
              }
            },
            { text: '知道了', action: null }
          ]);
        }
      } catch (err) {
        console.error('启动安装程序失败:', err);
        installBtn.disabled = false;
        installBtn.innerHTML = '<i data-lucide="play" style="width: 18px; height: 18px;"></i> 立即安装';
        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }
        showCustomAlert(`启动安装程序时发生错误\n\n错误信息: ${err.message}\n\n请手动打开下载文件夹，右键点击安装包选择"以管理员身份运行"`, 'error', [
          {
            text: '打开下载文件夹',
            action: async () => {
              try {
                await window.ipcRenderer.invoke('open-folder-in-explorer', installerPath);
              } catch (e) {
                console.error('打开文件夹失败:', e);
              }
            }
          },
          { text: '知道了', action: null }
        ]);
      }
    };
  }

  // 取消按钮
  if (cancelBtn) {
    cancelBtn.onclick = () => {
      closeInstallConfirmModal();
      showCustomAlert('安装包已保存到下载文件夹，您可以稍后手动运行安装。', 'info');
    };
  }
}

// 关闭安装确认弹窗
function closeInstallConfirmModal() {
  const modal = document.getElementById('installConfirmModal');
  if (modal) {
    modal.remove();
  }
  currentInstallerPath = null;
}

// 取消下载
function cancelDownloadUpdate() {
  downloadCancelled = true;
  console.log('[下载] 用户取消了下载');
  closeDownloadUpdateProgressModal();
}

// 在浏览器中打开下载链接
async function openDownloadInBrowser() {
  if (!currentDownloadUrl) return;

  try {
    const result = await window.ipcRenderer.invoke('open-download-url', currentDownloadUrl);
    if (result.success) {
      console.log('[下载] 已在浏览器中打开下载链接');
      // 关闭更新弹窗
      closeVersionUpdateModal();
      // 隐藏红点提示
      const dot = document.getElementById('version-update-dot');
      if (dot) {
        dot.style.display = 'none';
      }
      // 关闭进度弹窗
      closeDownloadUpdateProgressModal();
    } else {
      console.error('[下载] 打开下载链接失败:', result.error);
      showCustomAlert('打开下载链接失败: ' + (result.error || '未知错误'), 'error');
    }
  } catch (error) {
    console.error('[下载] 打开下载链接异常:', error);
    showCustomAlert('打开下载链接失败: ' + error.message, 'error');
  }
}

// 使用浏览器直接下载更新（用户从更新弹窗点击浏览器更新按钮）
async function openBrowserDownloadUrl() {
  try {
    // 获取下载链接
    let downloadUrl = null;

    if (versionUpdateInfo) {
      // downloadUrl 已由后端根据系统和芯片架构自动选择（Mac 区分 ARM/Intel）
      downloadUrl = versionUpdateInfo.downloadUrl;
    }

    if (!downloadUrl) {
      showCustomAlert('暂无可用的下载链接，请联系管理员获取最新版本', 'warning');
      return;
    }

    console.log('[下载] 使用浏览器下载:', downloadUrl);

    const result = await window.ipcRenderer.invoke('open-download-url', downloadUrl);
    if (result.success) {
      console.log('[下载] 已在浏览器中打开下载链接');
      showCustomAlert('已在浏览器中打开下载链接，请在浏览器中完成下载后手动运行安装程序', 'success');
      // 关闭更新弹窗
      closeVersionUpdateModal();
      // 隐藏红点提示
      const dot = document.getElementById('version-update-dot');
      if (dot) {
        dot.style.display = 'none';
      }
    } else {
      console.error('[下载] 打开下载链接失败:', result.error);
      showCustomAlert('打开下载链接失败: ' + (result.error || '未知错误'), 'error');
    }
  } catch (error) {
    console.error('[下载] 打开浏览器下载链接异常:', error);
    showCustomAlert('打开下载链接失败: ' + error.message, 'error');
  }
}


// 初始化全局防护机制
function initializeGlobalProtection() {
  console.log('🛡️ 初始化全局防护机制');

  // 监听页面可见性变化，确保强制更新弹窗始终显示
  document.addEventListener('visibilitychange', () => {
    if (isForceUpdateActive && !document.hidden) {
      // 页面重新可见时，确保强制更新弹窗显示
      setTimeout(() => {
        const modal = document.getElementById('versionUpdateModal');
        if (modal && modal.style.display !== 'flex') {
          modal.style.display = 'flex';
          console.log('🔄 强制更新弹窗已重新显示');
        }
      }, 100);
    }
  });

  // 监听窗口焦点变化
  window.addEventListener('focus', () => {
    if (isForceUpdateActive) {
      const modal = document.getElementById('versionUpdateModal');
      if (modal && modal.style.display !== 'flex') {
        modal.style.display = 'flex';
        console.log('🔄 强制更新弹窗已重新显示（焦点恢复）');
      }
    }
  });
}

// 设置强制更新防护机制
function setupForceUpdateProtection() {
  console.log('🔒 启用强制更新防护机制');

  // 防止页面刷新
  window.addEventListener('beforeunload', preventRefreshDuringForceUpdate);

  // 防止快捷键刷新
  document.addEventListener('keydown', preventRefreshKeysDuringForceUpdate);
}

// 移除强制更新防护机制
function removeForceUpdateProtection() {
  console.log('🔓 移除强制更新防护机制');

  isForceUpdateActive = false;

  window.removeEventListener('beforeunload', preventRefreshDuringForceUpdate);
  document.removeEventListener('keydown', preventRefreshKeysDuringForceUpdate);

  // 通知主进程关闭强制更新防护
  window.ipcRenderer.send('set-force-update-status', false);
}

// 防止页面刷新的事件处理器
function preventRefreshDuringForceUpdate(event) {
  // 如果正在退出，不阻止也不提示
  if (isQuitting) {
    return;
  }

  if (isForceUpdateActive) {
    event.preventDefault();
    event.returnValue = '当前版本已停止支持，必须更新才能继续使用。请点击"立即更新"按钮下载最新版本。';

    // 显示提示
    setTimeout(() => {
      showCustomAlert('当前版本已停止支持，无法刷新页面。\n\n请点击“立即更新”按钮下载最新版本。', 'warning');
    }, 100);

    return '当前版本已停止支持，必须更新才能继续使用。';
  }
}

// 防止快捷键刷新的事件处理器
function preventRefreshKeysDuringForceUpdate(event) {
  if (isForceUpdateActive) {
    // 只检测刷新快捷键：Cmd+R (macOS) 和 Ctrl+R (Windows/Linux)
    const isRefreshKey = (
      // macOS: Cmd+R
      (event.metaKey && event.key === 'r') ||
      // Windows/Linux: Ctrl+R
      (event.ctrlKey && event.key === 'r')
    );

    if (isRefreshKey) {
      event.preventDefault();
      event.stopPropagation();

      // 显示提示
      showCustomAlert('当前版本已停止支持，无法刷新页面。\n\n请点击“立即更新”按钮下载最新版本。', 'warning');

      // 确保弹窗仍然显示
      const modal = document.getElementById('versionUpdateModal');
      if (modal) {
        modal.style.display = 'flex';
        modal.focus();
      }

      return false;
    }
  }
}

// 关闭版本更新弹窗（仅正常非强制更新时可用）
function closeVersionUpdateModal() {
  if (versionUpdateInfo && versionUpdateInfo.forceUpdate) {
    // 强制更新时不允许关闭
    showCustomAlert('当前版本已停止支持，必须更新才能继续使用。\n\n请点击“立即更新”按钮下载最新版本。', 'warning');
    return;
  }

  if (versionUpdateInfo && versionUpdateInfo.isSupported === false) {
    // 维护模式时不允许关闭
    showCustomAlert('当前版本已进入维护模式，为了您的使用安全，强烈建议立即更新。\n\n请点击“立即下载最新版本”按钮。', 'warning');
    return;
  }

  const modal = document.getElementById('versionUpdateModal');
  if (modal) {
    modal.style.display = 'none';

    // 恢复页面交互
    document.body.style.pointerEvents = 'auto';

    console.log('✕ 用户关闭了版本更新弹窗');
  }

  // 清理版本更新信息
  versionUpdateInfo = null;
}

// 页面刷新时检测版本更新（静默检测）
// 注意：无论用户是否启用自动检查更新，都需要检测版本
// 用户设置只控制是否弹出普通更新弹窗，强制更新始终弹出
async function checkForUpdatesOnRefresh() {
  // 获取用户设置（用于判断普通更新是否弹窗）
  const autoCheckUpdatesEnabled = currentConfig.autoCheckUpdates !== false;

  // 检查弹窗是否已经显示，如果已显示则跳过检查
  const modal = document.getElementById('versionUpdateModal');
  if (modal && modal.style.display === 'flex') {
    console.log('⏳ 版本更新弹窗已显示，跳过页面刷新检测');
    return;
  }

  // 检查是否在冷却时间内
  const now = Date.now();
  if (now - lastVersionCheckTime < versionCheckCooldown) {
    console.log('⏳ 版本检测在冷却时间内，跳过页面刷新检测');
    return;
  }

  try {
    console.log('🔄 页面刷新，执行版本检测...');

    // 更新最后检测时间
    lastVersionCheckTime = now;

    const result = await window.ipcRenderer.invoke('check-for-updates');

    if (result.success) {
      // 验证返回的数据完整性
      if (!result.currentVersion || !result.latestVersion) {
        console.error('❌ 版本检测返回数据不完整:', result);
        return; // 静默失败
      }

      if (result.hasUpdate) {
        console.log(`🆕 检测到版本更新: ${result.currentVersion} -> ${result.latestVersion}`);

        // 显示红点提示（无论设置如何都显示红点）
        const dot = document.getElementById('version-update-dot');
        if (dot) {
          dot.style.display = 'inline-block';
        } else {
          console.warn('[更新检查] 找不到红点元素 #version-update-dot');
        }

        // 判断是否需要弹出更新弹窗：
        // 1. 强制更新（forceUpdate === true）：始终弹出
        // 2. 版本不支持（isSupported === false）：始终弹出
        // 3. 普通更新：根据用户设置决定是否弹出
        const isForceUpdateRequired = result.forceUpdate === true || result.isSupported === false;

        if (isForceUpdateRequired) {
          console.log('⚠️ 检测到强制更新，无论用户设置如何都弹出更新弹窗');
          showVersionUpdateModal(result);
        } else if (autoCheckUpdatesEnabled) {
          console.log('📢 普通更新，用户已启用自动检查更新，弹出更新弹窗');
          showVersionUpdateModal(result);
        } else {
          console.log('🔇 普通更新，用户已禁用自动检查更新弹窗，仅显示红点提示');
        }
      } else {
        console.log(`✅ 当前版本 ${result.currentVersion} 已是最新版本`);
        // 隐藏红点提示
        const dot = document.getElementById('version-update-dot');
        if (dot) {
          dot.style.display = 'none';
        }
      }
    } else {
      console.warn('⚠️ 版本检测失败:', result.error);
      // 静默失败，不显示错误提示
    }
  } catch (error) {
    console.error('❌ 页面刷新版本检测异常:', error);
    // 静默失败，不显示错误提示
  }
}


let currentConfig = {
  emailDomains: ['example.com'],
  emailConfig: null,
  passwordMode: 'random'  // 默认生成高强度随机密码
};

// 切换账号UI的状态
let switchAccountsCache = [];
let selectedSwitchAccountId = '';
let usedAccountIds = new Set(); // 已使用账号ID集合（持久化到localStorage）
let deleteMode = false; // 账号管理-删除账号模式
let isRegistering = false; // 批量注册进行中标志，防止重复点击

function loadUsedAccountsFromStorage() {
  try {
    const raw = localStorage.getItem('usedAccounts');
    if (raw) {
      const arr = JSON.parse(raw);
      usedAccountIds = new Set(Array.isArray(arr) ? arr : []);
    }
  } catch { }
}

function saveUsedAccountsToStorage() {
  try {
    localStorage.setItem('usedAccounts', JSON.stringify(Array.from(usedAccountIds)));
  } catch { }
}

// 标签页逻辑（页面特定的初始化）
window.switchTabLogic = function (tabName) {
  if (tabName === 'register') {
    // 合并后：在"批量注册 / 账号管理"页刷新账号列表
    if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
      AccountManager.loadAccounts();
    } else if (typeof loadAccounts === 'function') {
      loadAccounts();
    }
  } else if (tabName === 'switch') {
    loadAccountsForSwitch();
    loadCurrentMachineId();
  } else if (tabName === 'token') {
    // Token获取工具页面，加载JS模块
    try {
      // 如果模块还没有加载，则加载它
      if (!window.TokenGetter) {
        console.log('加载Token获取模块...');
        window.TokenGetter = require('./js/tokenGetter');
        // 初始化模块
        window.TokenGetter.initialize('tokenGetterContainer');
      }
    } catch (error) {
      console.error('Token获取模块加载失败:', error);
      const container = document.getElementById('tokenGetterContainer');
      if (container) {
        container.innerHTML = `
          <div class="status-message status-error" style="padding:20px;">
            <h3>加载失败</h3>
            <p>无法加载Token获取模块: ${error.message}</p>
          </div>
        `;
      }
    }
  } else if (tabName === 'settings') {
    // loadSettings 是 async 函数，确保配置加载完成
    loadSettings();
    // loadMembershipStatus 已在 loadSettings 内部调用，无需重复调用
  } else if (tabName === 'announcements') {
    // 切换到公告页面时，加载并渲染公告
    if (typeof loadAnnouncements === 'function') {
      loadAnnouncements();
    } else if (typeof renderAnnouncementsPage === 'function') {
      renderAnnouncementsPage();
    }
  }
};

// 切换标签页（兼容旧UI）
function switchTab(tabName) {
  // 检查是否是新UI
  const isNewUI = document.querySelector('.app-container');

  if (!isNewUI) {
    // 旧UI逻辑
    document.querySelectorAll('.tab').forEach(tab => tab.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(content => content.classList.remove('active'));

    if (event && event.target) {
      event.target.classList.add('active');
    }
    const content = document.getElementById(tabName);
    if (content) {
      content.classList.add('active');
    }
  }

  // 执行页面特定的逻辑
  window.switchTabLogic(tabName);
}

// 渲染“切换账号”网格（无搜索，直接展示）
function renderSwitchAccountsGrid() {
  const grid = document.getElementById('switchAccountsGrid');
  if (!grid) return;

  // 过滤掉已使用账号
  const list = (switchAccountsCache || []).filter(acc => !usedAccountIds.has(acc.id));

  if (!list || list.length === 0) {
    grid.innerHTML = `<div style="color:#999; padding:10px;">暂无账号</div>`;
    return;
  }

  grid.innerHTML = list.map(acc => {
    const expiry = calculateExpiry(acc.createdAt);
    const selected = acc.id === selectedSwitchAccountId;
    const borderColor = selected ? '#0071e3' : 'rgba(0,0,0,0.06)';
    const bg = selected ? '#eaf3ff' : '#f5f5f7';
    const statusBadge = expiry.isExpired
      ? `<span class="badge" style="background:#e74c3c;">已到期</span>`
      : `<span class="badge" style="background:${expiry.expiryColor};">${expiry.expiryText}</span>`;

    return `
      <div class="switch-account-card" data-id="${acc.id}" style="background:${bg}; border-color:${borderColor};">
        ${statusBadge}
        <div class="email">${acc.email}</div>
        <div class="meta">到期: ${expiry.expiryDate.toLocaleDateString()}</div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('.switch-account-card').forEach(card => {
    card.addEventListener('click', () => {
      const id = card.getAttribute('data-id');
      selectedSwitchAccountId = id;
      const selectedEl = document.getElementById('selectedSwitchAccount');
      const acc = switchAccountsCache.find(a => a.id === id);
      if (selectedEl && acc) {
        selectedEl.textContent = `已选择账号：${acc.email}`;
      }
      renderSwitchAccountsGrid();
    });
  });
}

// 渲染“已使用账号”网格
function renderUsedAccountsGrid() {
  const grid = document.getElementById('usedAccountsGrid');
  if (!grid) return;
  const list = (switchAccountsCache || []).filter(acc => usedAccountIds.has(acc.id));
  if (list.length === 0) {
    grid.innerHTML = `<div style="color:#999; padding:10px;">暂无已使用账号</div>`;
    return;
  }
  grid.innerHTML = list.map(acc => {
    const expiry = calculateExpiry(acc.createdAt);
    const statusBadge = expiry.isExpired
      ? `<span class="badge" style="background:#e74c3c;">已到期</span>`
      : `<span class="badge" style="background:${expiry.expiryColor};">${expiry.expiryText}</span>`;
    return `
      <div class="used-account-card" data-id="${acc.id}">
        ${statusBadge}
        <div class="email">${acc.email}</div>
        <div class="meta" style="display:flex; justify-content:space-between; align-items:center;">
          <span>到期: ${expiry.expiryDate.toLocaleDateString()}</span>
          <button class="btn" data-action="restore" style="padding:4px 8px; font-size:11px; margin:0;">撤销</button>
        </div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('.used-account-card button[data-action="restore"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const card = btn.closest('.used-account-card');
      const id = card && card.getAttribute('data-id');
      if (!id) return;
      restoreUsedAccount(id);
    });
  });
}

function markAccountUsed(id) {
  if (!id) return;
  usedAccountIds.add(id);
  saveUsedAccountsToStorage();
  // 清除已选提示（避免选中的是已使用的账号）
  if (selectedSwitchAccountId === id) {
    selectedSwitchAccountId = '';
    const selectedEl = document.getElementById('selectedSwitchAccount');
    if (selectedEl) selectedEl.textContent = '未选择账号';
  }
  renderSwitchAccountsGrid();
  renderUsedAccountsGrid();
}

function restoreUsedAccount(id) {
  if (!id) return;
  usedAccountIds.delete(id);
  saveUsedAccountsToStorage();
  renderSwitchAccountsGrid();
  renderUsedAccountsGrid();
}

// ==================== 批量注册 ====================

// 保存傻瓜式注册偏好（用户切换复选框时调用）
// 傻瓜式注册为高级功能，仅限高级用户使用
async function saveFoolishModePreference(enabled) {
  try {
    // 如果尝试启用，先检查是否为高级用户
    if (enabled) {
      const membershipResult = await window.ipcRenderer.invoke('get-membership-status');
      const isVip = membershipResult.success ? membershipResult.data.isVip : false;
      const membershipData = membershipResult.success ? membershipResult.data.membershipData : {};

      // 检查是否为高级授权
      let isVipMember = false;
      if (window.MembershipManager) {
        isVipMember = window.MembershipManager.isVipMember(membershipData);
      } else {
        // 如果没有MembershipManager，使用简单的检查
        isVipMember = isVip || (membershipData && membershipData.authorized === true);
      }

      // 如果不是高级用户，阻止启用并显示提示
      if (!isVipMember) {
        // 恢复复选框状态
        const checkbox = document.getElementById('foolishRegisterCheckbox');
        if (checkbox) checkbox.checked = false;

        // 显示提示并弹出购买卡片
        showCustomAlert('傻瓜式注册为高级功能，您可以前往设置界面进行解锁体验。开通后可直接使用傻瓜式注册功能，无需配置域名和邮箱！', 'warning', '知道啦');

        // 弹出高级功能购买卡片
        if (typeof showMembershipUpgradeModal === 'function') {
          showMembershipUpgradeModal();
        }

        console.log('⚠️ 傻瓜式注册为高级功能，当前用户未授权');
        return;
      }
    }

    // 高级用户或关闭功能：正常保存偏好
    currentConfig.foolishModeEnabled = enabled;
    console.log('💾 傻瓜式注册偏好已更新:', enabled);

    // 傻瓜式注册模式下隐藏并发线程选项（只支持单并发）
    const threadsContainer = document.getElementById('registerThreadsContainer');
    if (threadsContainer) {
      threadsContainer.style.display = enabled ? 'none' : 'block';
    }

    // 保存到 localStorage
    localStorage.setItem('windsurfConfig', JSON.stringify(currentConfig));

    // 异步保存到配置文件（不等待结果，避免阻塞UI）
    window.ipcRenderer.invoke('save-windsurf-config', currentConfig).then(result => {
      if (result.success) {
        console.log('✅ 傻瓜式注册偏好已保存到配置文件');
      } else {
        console.warn('⚠️ 保存傻瓜式注册偏好到文件失败:', result.error);
      }
    }).catch(error => {
      console.warn('⚠️ 调用IPC保存傻瓜式注册偏好失败:', error);
    });
  } catch (error) {
    console.error('❌ 保存傻瓜式注册偏好失败:', error);
    // 出错时恢复复选框状态
    const checkbox = document.getElementById('foolishRegisterCheckbox');
    if (checkbox) checkbox.checked = false;
  }
}

async function startBatchRegister() {
  // 防止重复点击
  if (isRegistering) {
    addRegisterLog('批量注册正在进行中，请勿重复点击', 'warning');
    return;
  }

  const count = parseInt(document.getElementById('registerCount').value);
  const threads = parseInt(document.getElementById('registerThreads').value);

  if (!count || count < 1) {
    showCustomAlert('请输入有效的注册数量', 'warning');
    return;
  }

  if (!threads || threads < 1) {
    showCustomAlert('请输入有效的并发数', 'warning');
    return;
  }

  // 读取傻瓜式注册复选框状态
  const foolishRegisterCheckbox = document.getElementById('foolishRegisterCheckbox');
  const foolishMode = foolishRegisterCheckbox ? foolishRegisterCheckbox.checked : false;

  // 傻瓜式注册模式强制使用单并发（因为临时邮箱服务需要绕过Cloudflare保护，不支持多并发）
  let effectiveThreads = threads;
  if (foolishMode) {
    addRegisterLog('启用傻瓜式注册模式：使用服务器邮箱', 'info');
    if (threads > 1) {
      effectiveThreads = 1;
      addRegisterLog('⚠️ 傻瓜式注册模式仅支持单窗口顺序注册，已自动调整并发数为1', 'warning');
    }
  }

  // 检查并发现成功能（并发数>1需要高级功能）
  if (threads > 1) {
    try {
      const membershipResult = await window.ipcRenderer.invoke('get-membership-status');
      const isVip = membershipResult.success ? membershipResult.data.isVip : false;
      const membershipData = membershipResult.success ? membershipResult.data.membershipData : {};

      // 检查是否为高级授权
      if (window.MembershipManager && !window.MembershipManager.isVipMember(membershipData)) {
        // 并发现成功能为高级功能
        showCustomAlert('该功能为高级功能，您可以前往设置界面进行解锁体验。开通后可直接使用节省积分与无感换号，欢迎体验！', 'warning', '知道啦');
        // 跳转到支付页面
        if (typeof showMembershipUpgradeModal === 'function') {
          showMembershipUpgradeModal();
        }
        return;
      }
    } catch (error) {
      console.error('检查授权状态失败:', error);
      // 如果检查失败，阻止使用并发现成功能
      showCustomAlert('该功能为高级功能，您可以前往设置界面进行解锁体验。开通后可直接使用节省积分与无感换号，欢迎体验！', 'warning', '知道啦');
      if (typeof showMembershipUpgradeModal === 'function') {
        showMembershipUpgradeModal();
      }
      return;
    }
  }

  // 傻瓜式注册模式不需要 IMAP 邮箱配置
  if (!foolishMode && !currentConfig.emailConfig) {
    showCustomAlert('请先在系统设置中配置IMAP邮箱', 'warning');
    return;
  }

  // 检查授权注册限制
  try {
    const membershipResult = await window.ipcRenderer.invoke('get-membership-status');
    const membershipData = membershipResult.success ? membershipResult.data.membershipData : {};

    if (window.UsageTracker && window.MembershipManager) {
      const usageData = await window.UsageTracker.getUsageData();
      const canRegister = window.MembershipManager.canRegister(count, membershipData, usageData);

      if (!canRegister.allowed) {
        showCustomAlert(canRegister.message, 'warning');
        return;
      }
    }
  } catch (error) {
    console.error('检查注册限制失败:', error);
    // 如果检查失败，继续执行（不阻止注册）
  }

  // 切换到进度视图
  if (typeof showRegisterProgress === 'function') {
    showRegisterProgress();
  }

  // 设置注册状态
  isRegistering = true;
  
  // 重置取消按钮状态
  const modalCancelBtn = document.getElementById('modalCancelBtn');
  if (modalCancelBtn) {
    modalCancelBtn.className = 'btn btn-danger';
    modalCancelBtn.onclick = cancelBatchRegister;
    modalCancelBtn.innerHTML = '<i data-lucide="x-circle" style="width: 16px; height: 16px;"></i>取消注册';
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }

  // 傻瓜式模式：显示可视化进度指示器
  if (foolishMode && typeof showFoolishModeProgress === 'function') {
    showFoolishModeProgress();
  }

  // 初始化统计
  updateRegisterStats(count, 0, 0, 0);
  addRegisterLog(`开始批量注册，总数量: ${count}, 并发数: ${effectiveThreads}`, 'info');

  try {
    // 注册前强制刷新域名配置（避免使用缓存）
    if (window.DomainManager && window.DomainManager.init) {
      await window.DomainManager.init();
      addRegisterLog(`📋 已刷新域名配置: ${currentConfig.emailDomains.join(', ')}`, 'info');
    }

    const result = await window.ipcRenderer.invoke('batch-register', {
      count,
      threads: effectiveThreads,
      foolishMode,
      ...currentConfig
    });

    const successCount = result.filter(r => r.success).length;
    const failedCount = result.filter(r => !r.success).length;
    const failedResults = result.filter(r => !r.success);

    // 更新统计
    updateRegisterStats(count, successCount, failedCount, 100);

    // 输出结果日志
    result.forEach((r, index) => {
      if (r.success) {
        addRegisterLog(`✓ [${index + 1}/${count}] 注册成功: ${r.email}`, 'success');
      } else {
        addRegisterLog(`✗ [${index + 1}/${count}] 注册失败: ${r.error || '未知错误'}`, 'error');
      }
    });

    addRegisterLog(`批量注册完成！成功: ${successCount}, 失败: ${failedCount}`, successCount > 0 ? 'success' : 'error');

    // 更新使用计数（仅统计成功注册的数量）
    if (successCount > 0 && window.UsageTracker) {
      try {
        await window.UsageTracker.incrementRegisterCount(successCount);
      } catch (error) {
        console.error('更新注册计数失败:', error);
      }
    }

    // 刷新账号列表
    loadAccounts();
  } catch (error) {
    console.error('批量注册错误:', error);
    addRegisterLog(`批量注册失败: ${error.message || '未知错误'}`, 'error');
  } finally {
    // 恢复状态
    isRegistering = false;
    
    // 将取消按钮变为完成按钮
    const modalCancelBtn = document.getElementById('modalCancelBtn');
    if (modalCancelBtn) {
      modalCancelBtn.className = 'btn btn-primary';
      modalCancelBtn.onclick = closeBatchRegisterModal;
      modalCancelBtn.innerHTML = '<i data-lucide="check-circle" style="width: 16px; height: 16px;"></i>完成';
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }
  }
}

// 取消批量注册
async function cancelBatchRegister() {
  if (!isRegistering) {
    return;
  }

  addRegisterLog('正在取消批量注册...', 'warning');

  try {
    const result = await window.ipcRenderer.invoke('cancel-batch-register');
    if (result.success) {
      addRegisterLog('批量注册已取消', 'info');
      isRegistering = false;
    } else {
      addRegisterLog(`取消失败: ${result.message || '未知错误'}`, 'error');
    }
  } catch (error) {
    console.error('取消注册错误:', error);
    addRegisterLog(`取消失败: ${error.message}`, 'error');
  }
}

// 监听注册进度
window.ipcRenderer.on('registration-progress', (event, progress) => {
  const percent = Math.round((progress.current / progress.total) * 100);
  updateRegisterStats(progress.total, progress.success || 0, progress.failed || 0, percent);
  addRegisterLog(`进度: ${progress.current}/${progress.total} (${percent}%)`, 'info');
});

// 监听实时日志
window.ipcRenderer.on('registration-log', (event, log) => {
  if (log && log.message) {
    addRegisterLog(log.message, log.type || 'info');
  } else if (typeof log === 'string') {
    addRegisterLog(log, 'info');
  }
});

// ==================== 账号管理 ====================

/**
 * 计算账号到期信息
 * Pro试用期为13天
 */
function calculateExpiry(createdAt, expiresAt) {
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
      daysLeft: null,
      isExpired: false,
      expiryText: '-',
      expiryColor: '#999999'
    };
  }

  const now = new Date();
  const daysLeft = Math.ceil((expiry - now) / (1000 * 60 * 60 * 24));
  const isExpired = daysLeft <= 0;

  return {
    expiryDate: expiry,
    daysLeft,
    isExpired,
    expiryText: isExpired ? '已到期' : `剩余${daysLeft}天`,
    expiryColor: isExpired ? '#e74c3c' : (daysLeft <= 3 ? '#ff9500' : '#007aff')
  };
}

// ==================== 账号管理功能 ====================
// 注意：以下函数已迁移到 js/accountManager.js
// - loadAccounts()
// - showAddAccountForm()
// - hideAddAccountForm()
// - addManualAccount()
// - deleteAccount()
// - deleteAllAccounts()
// - exportAccounts()
// - exportSingleAccount()
// - switchAccount()
// - viewAccountDetails()
// - refreshAccountInfo()
// - togglePassword()
// - copyEmailText()
// - copyPasswordText()
//
// 全局包装器在 accountManager.js 末尾定义，HTML 中的 onclick 调用会自动使用新实现
// 以下代码保留作为备份参考，实际不再使用
/*
async function loadAccounts() {
  // 此函数已迁移到 js/accountManager.js
  // 保留代码作为备份
  
  // 构造表头
  let html = `
    <div class="account-item header">
      <div class="acc-col acc-col-index">#</div>
      <div class="acc-col acc-col-email">邮箱</div>
      <div class="acc-col acc-col-password">密码</div>
      <div class="acc-col acc-col-type">类型</div>
      <div class="acc-col acc-col-credits">积分</div>
      <div class="acc-col acc-col-usage">使用率</div>
      <div class="acc-col acc-col-expiry">到期时间</div>
      <div class="acc-col acc-col-status">Token</div>
      <div class="acc-col acc-col-actions">操作</div>
    </div>
  `;
  
  html += accounts.map((acc, index) => {
    const expiry = calculateExpiry(acc.createdAt, acc.expiresAt);
    
    // 获取 Token 状态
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
      // 没有到期时间的账号算作活跃
      activeCount++;
    }

    const expiryText = expiry.expiryDate
      ? expiry.expiryDate.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
      : '-';

    // 使用新的 Token 状态
    const tokenStatusText = tokenStatus.text;
    const tokenStatusColor = tokenStatus.color;

    const safePassword = acc.password || '';
    
    // 类型和积分（预留字段，默认为空）
    const accountType = acc.type || 'PRO';
    const accountCredits = acc.credits !== undefined ? acc.credits : '-';
    const accountUsage = acc.usage !== undefined ? acc.usage + '%' : '-';
    
    // 密码显示（默认隐藏）
    const maskedPassword = '••••••';

    return `
      <div class="account-item" data-id="${acc.id}" data-email="${acc.email}" data-password="${safePassword}">
        <div class="acc-col acc-col-index">${index + 1}</div>
        <div class="acc-col acc-col-email" onclick="copyEmailText(event)" title="点击复制: ${acc.email}">${acc.email || ''}</div>
        <div class="acc-col acc-col-password" data-password="${safePassword}">
          <span class="password-display password-masked">${maskedPassword}</span>
          <span class="password-display password-text" style="display:none;" onclick="copyPasswordText(event)" title="点击复制密码">${safePassword}</span>
          <button class="password-toggle" onclick="togglePassword(event)" title="显示/隐藏密码">
            <i data-lucide="eye" style="width: 12px; height: 12px;"></i>
          </button>
        </div>
        <div class="acc-col acc-col-type">${accountType || '-'}</div>
        <div class="acc-col acc-col-credits">${accountCredits}</div>
        <div class="acc-col acc-col-usage">${accountUsage}</div>
        <div class="acc-col acc-col-expiry">${expiryText}</div>
        <div class="acc-col acc-col-status" style="color:${tokenStatusColor};">${tokenStatusText}</div>
        <div class="acc-col acc-col-actions">
          <button class="acc-btn-icon" data-tooltip="切换账号" data-id="${acc.id}" data-email="${acc.email}" data-password="${safePassword}" onclick="switchAccount(event)">
            <i data-lucide="user" style="width: 13px; height: 13px; color: #6e6e73;"></i>
          </button>
          <button class="acc-btn-icon" data-tooltip="查看完整信息" data-account='${JSON.stringify(acc).replace(/'/g, "&apos;")}' onclick="viewAccountDetails(event)">
            <i data-lucide="eye" style="width: 13px; height: 13px; color: #6e6e73;"></i>
          </button>
          <button class="acc-btn-icon" data-tooltip="刷新积分" data-account='${JSON.stringify(acc).replace(/'/g, "&apos;")}' onclick="refreshAccountInfo(event)">
            <i data-lucide="refresh-cw" style="width: 13px; height: 13px; color: #6e6e73;"></i>
          </button>
          <button class="acc-btn-icon" data-tooltip="导出账号" data-account='${JSON.stringify(acc).replace(/'/g, "&apos;")}' onclick="exportSingleAccount(event)">
            <i data-lucide="download" style="width: 13px; height: 13px; color: #6e6e73;"></i>
          </button>
          <button class="acc-btn-icon acc-btn-danger" data-tooltip="删除账号" data-id="${acc.id}" data-email="${acc.email}" onclick="deleteAccount(event)">
            <i data-lucide="trash-2" style="width: 13px; height: 13px;"></i>
          </button>
        </div>
      </div>
    `;
  }).join('');

  listEl.innerHTML = html;
  
  // 初始化Lucide图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
  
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

  // 绑定刷新按钮点击事件（保留旧的以防兼容性问题）
  Array.from(listEl.querySelectorAll('.refresh-account-btn')).forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const accountData = btn.getAttribute('data-account');
      
      try {
        const account = JSON.parse(accountData.replace(/&apos;/g, "'"));
        
        // 检查是否有 refreshToken
        if (!account.refreshToken) {
          showToast('该账号缺少 Refresh Token，无法刷新', 'error');
          return;
        }
        
        // 显示加载状态
        const icon = btn.querySelector('i');
        const originalClass = icon.getAttribute('data-lucide');
        icon.setAttribute('data-lucide', 'loader-2');
        icon.style.animation = 'spin 1s linear infinite';
        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }
        btn.disabled = true;
        
        // 查询积分信息
        if (typeof window.AccountQuery !== 'undefined') {
          const result = await window.AccountQuery.queryAccount(account);
          
          if (result.success) {
            // 更新 UI
            const row = btn.closest('.account-item');
            const email = row.querySelector('.acc-col-email')?.textContent;
            
            // 更新订阅类型
            const typeElement = row.querySelector('.acc-col-type');
            if (typeElement) {
              typeElement.textContent = result.planName || '-';
            }
            
            // 更新积分
            const creditsElement = row.querySelector('.account-col-credits');
            if (creditsElement) {
              creditsElement.textContent = `${result.usedCredits}/${result.totalCredits}`;
              if (result.usagePercentage >= 80) {
                creditsElement.style.color = '#ff3b30';
              } else if (result.usagePercentage >= 50) {
                creditsElement.style.color = '#ff9500';
              } else {
                creditsElement.style.color = '#34c759';
              }
            }
            
            // 更新使用率
            const usageElement = row.querySelector('.account-col-usage');
            if (usageElement) {
              usageElement.textContent = `${result.usagePercentage}%`;
              if (result.usagePercentage >= 80) {
                usageElement.style.color = '#ff3b30';
              } else if (result.usagePercentage >= 50) {
                usageElement.style.color = '#ff9500';
              } else {
                usageElement.style.color = '#34c759';
              }
            }
            
            showToast('刷新成功！', 'success');
          } else {
            showToast('刷新失败：' + (result.error || '未知错误'), 'error');
          }
        } else {
          showToast('查询模块未加载', 'error');
        }
        
        // 恢复按钮状态
        icon.setAttribute('data-lucide', originalClass);
        icon.style.animation = '';
        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }
        btn.disabled = false;
        
      } catch (error) {
        console.error('刷新账号失败:', error);
        showToast('刷新失败：' + error.message, 'error');
        
        // 恢复按钮状态
        const icon = btn.querySelector('i');
        icon.setAttribute('data-lucide', 'refresh-cw');
        icon.style.animation = '';
        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }
        btn.disabled = false;
      }
    });
  });

  // 绑定右键菜单
  Array.from(listEl.querySelectorAll('.account-item:not(.header)')).forEach(row => {
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const email = row.querySelector('.acc-col-email')?.textContent;
      const account = accounts.find(acc => acc.email === email);
      if (account) {
        showAccountContextMenu(e, account);
      }
    });
  });

  // 事件处理已移至 onclick 属性，不需要额外绑定

  // 移除行点击事件（不再需要复制功能）
}
*/
// 以上 loadAccounts 函数已注释，实际使用 js/accountManager.js 中的实现

// ==================== 全局账号操作函数 ====================

// Toast 提示函数
// showToast 函数已统一定义在下方（第3722行附近），此处不再重复定义

// 账号详情弹窗函数
window.showAccountDetailsModal = async function (account) {
  // 查询最新的积分信息
  let usageInfo = null;
  if (account.refreshToken && typeof window.AccountQuery !== 'undefined') {
    try {
      usageInfo = await window.AccountQuery.queryAccount(account);
    } catch (error) {
      console.error('查询积分失败:', error);
    }
  }

  // SVG 图标常量（替代 emoji）
  const svgCheck = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#34c759" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:2px;"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>';
  const svgXMark = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ff3b30" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:2px;"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>';
  const svgWarn = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#ff9500" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:2px;"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';
  const svgChart = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#007aff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:4px;"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>';
  const svgZap = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#ff9500" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:4px;"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
  const svgUsers = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#6e6e73" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:4px;"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>';
  const svgBot = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#007aff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:middle;margin-right:4px;"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M15 2v2"/><path d="M15 20v2"/><path d="M2 15h2"/><path d="M2 9h2"/><path d="M20 15h2"/><path d="M20 9h2"/><path d="M9 2v2"/><path d="M9 20v2"/></svg>';

  const modalHTML = `
    <div class="modal-overlay" id="accountDetailsModal" onclick="if(event.target===this) this.remove()">
      <div class="modal-content" style="max-width: 600px; max-height: 80vh; overflow-y: auto;">
        <div class="modal-header">
          <h2 style="margin: 0; font-size: 20px;">账号详情</h2>
          <button class="modal-close" onclick="document.getElementById('accountDetailsModal').remove()">
            <i data-lucide="x" style="width: 20px; height: 20px;"></i>
          </button>
        </div>
        <div class="modal-body" style="padding: 24px;">
          <div style="display: flex; flex-direction: column; gap: 16px;">
            <div class="detail-section">
              <h3 style="margin: 0 0 12px 0; font-size: 16px; color: #1d1d1f;">基本信息</h3>
              <div class="detail-grid">
                <div class="detail-item"><span class="detail-label">邮箱:</span><span class="detail-value">${account.email || '-'}</span></div>
                <div class="detail-item"><span class="detail-label">密码:</span><span class="detail-value">${account.password || '-'}</span></div>
                <div class="detail-item"><span class="detail-label">创建时间:</span><span class="detail-value">${account.createdAt ? new Date(account.createdAt).toLocaleString('zh-CN') : '-'}</span></div>
              </div>
            </div>
            
            ${usageInfo && usageInfo.success ? `
            <div class="detail-section">
              <h3 style="margin: 0 0 12px 0; font-size: 16px; color: #1d1d1f;">${svgChart}配额信息</h3>
              <div class="detail-grid">
                <div class="detail-item"><span class="detail-label">订阅类型:</span><span class="detail-value" style="color: ${usageInfo.planName === 'Pro' ? '#007aff' : usageInfo.planName === 'Trial' ? '#34c759' : '#86868b'}; font-weight: 600;">${usageInfo.planName}</span></div>
                <div class="detail-item"><span class="detail-label">计费策略:</span><span class="detail-value">${(usageInfo.billingStrategy || '-').replace('BILLING_STRATEGY_', '')}</span></div>
                <div class="detail-item"><span class="detail-label">日配额剩余:</span><span class="detail-value" style="color: ${(usageInfo.dailyQuotaRemainingPercent || 0) >= 60 ? '#34c759' : (usageInfo.dailyQuotaRemainingPercent || 0) >= 30 ? '#ff9500' : '#ff3b30'}; font-weight: 600;">${usageInfo.dailyQuotaRemainingPercent !== undefined ? usageInfo.dailyQuotaRemainingPercent + '%' : '-'}</span></div>
                <div class="detail-item"><span class="detail-label">周配额剩余:</span><span class="detail-value" style="color: ${(usageInfo.weeklyQuotaRemainingPercent || 0) >= 60 ? '#34c759' : (usageInfo.weeklyQuotaRemainingPercent || 0) >= 30 ? '#ff9500' : '#ff3b30'}; font-weight: 600;">${usageInfo.weeklyQuotaRemainingPercent !== undefined ? usageInfo.weeklyQuotaRemainingPercent + '%' : '-'}</span></div>
                <div class="detail-item"><span class="detail-label">日配额刷新:</span><span class="detail-value">${usageInfo.dailyQuotaResetAtUnix ? new Date(parseInt(usageInfo.dailyQuotaResetAtUnix) * 1000).toLocaleString('zh-CN') : '-'}</span></div>
                <div class="detail-item"><span class="detail-label">周配额刷新:</span><span class="detail-value">${usageInfo.weeklyQuotaResetAtUnix ? new Date(parseInt(usageInfo.weeklyQuotaResetAtUnix) * 1000).toLocaleString('zh-CN') : '-'}</span></div>
                <div class="detail-item"><span class="detail-label">Prompt配额上限:</span><span class="detail-value">${usageInfo.availablePromptCredits || '-'}</span></div>
                <div class="detail-item"><span class="detail-label">Flow配额上限:</span><span class="detail-value">${usageInfo.availableFlowCredits || '-'}</span></div>
                <div class="detail-item"><span class="detail-label">月度Prompt限额:</span><span class="detail-value">${usageInfo.monthlyPromptCredits || '-'}</span></div>
                <div class="detail-item"><span class="detail-label">月度Flow限额:</span><span class="detail-value">${usageInfo.monthlyFlowCredits || '-'}</span></div>
                <div class="detail-item"><span class="detail-label">套餐开始:</span><span class="detail-value">${usageInfo.planStart ? new Date(usageInfo.planStart).toLocaleString('zh-CN') : '-'}</span></div>
                <div class="detail-item"><span class="detail-label">套餐到期:</span><span class="detail-value">${usageInfo.expiresAt ? new Date(usageInfo.expiresAt).toLocaleString('zh-CN') : '-'}</span></div>
              </div>
            </div>

            ${usageInfo.planInfo ? `
            <div class="detail-section">
              <h3 style="margin: 0 0 12px 0; font-size: 16px; color: #1d1d1f;">${svgZap}套餐能力</h3>
              <div class="detail-grid">
                <div class="detail-item"><span class="detail-label">浏览器功能:</span><span class="detail-value" style="color: ${usageInfo.planInfo.browserEnabled ? '#34c759' : '#ff3b30'};">${usageInfo.planInfo.browserEnabled ? svgCheck + ' 支持' : svgXMark + ' 不支持'}</span></div>
                <div class="detail-item"><span class="detail-label">网页搜索:</span><span class="detail-value" style="color: ${usageInfo.planInfo.cascadeWebSearchEnabled ? '#34c759' : '#ff3b30'};">${usageInfo.planInfo.cascadeWebSearchEnabled ? svgCheck + ' 支持' : svgXMark + ' 不支持'}</span></div>
                <div class="detail-item"><span class="detail-label">自动执行命令:</span><span class="detail-value" style="color: ${usageInfo.planInfo.cascadeCanAutoRunCommands ? '#34c759' : '#ff3b30'};">${usageInfo.planInfo.cascadeCanAutoRunCommands ? svgCheck + ' 支持' : svgXMark + ' 不支持'}</span></div>
                <div class="detail-item"><span class="detail-label">后台运行:</span><span class="detail-value" style="color: ${usageInfo.planInfo.canAllowCascadeInBackground ? '#34c759' : '#ff3b30'};">${usageInfo.planInfo.canAllowCascadeInBackground ? svgCheck + ' 支持' : svgXMark + ' 不支持'}</span></div>
                <div class="detail-item"><span class="detail-label">自动补全快速模式:</span><span class="detail-value">${usageInfo.planInfo.hasAutocompleteFastMode ? svgCheck + ' 支持' : svgXMark + ' 不支持'}</span></div>
                <div class="detail-item"><span class="detail-label">Tab跳转:</span><span class="detail-value">${usageInfo.planInfo.hasTabToJump ? svgCheck + ' 支持' : svgXMark + ' 不支持'}</span></div>
                <div class="detail-item"><span class="detail-label">最大输入Token:</span><span class="detail-value">${usageInfo.planInfo.maxNumChatInputTokens || '-'}</span></div>
                <div class="detail-item"><span class="detail-label">自定义指令上限:</span><span class="detail-value">${usageInfo.planInfo.maxCustomChatInstructionCharacters || '-'} 字符</span></div>
                <div class="detail-item"><span class="detail-label">固定上下文上限:</span><span class="detail-value">${usageInfo.planInfo.maxNumPinnedContextItems || '-'} 个</span></div>
                <div class="detail-item"><span class="detail-label">本地索引上限:</span><span class="detail-value">${usageInfo.planInfo.maxLocalIndexSize || '-'}</span></div>
              </div>
            </div>

            ${usageInfo.planInfo.defaultTeamConfig ? `
            <div class="detail-section">
              <h3 style="margin: 0 0 12px 0; font-size: 16px; color: #1d1d1f;">${svgUsers}团队配置</h3>
              <div class="detail-grid">
                <div class="detail-item"><span class="detail-label">MCP服务器:</span><span class="detail-value">${usageInfo.planInfo.defaultTeamConfig.allowMcpServers ? svgCheck + ' 允许' : svgXMark + ' 禁止'}</span></div>
                <div class="detail-item"><span class="detail-label">自动执行命令:</span><span class="detail-value">${usageInfo.planInfo.defaultTeamConfig.allowAutoRunCommands ? svgCheck + ' 允许' : svgXMark + ' 禁止'}</span></div>
                <div class="detail-item"><span class="detail-label">应用部署:</span><span class="detail-value">${usageInfo.planInfo.defaultTeamConfig.allowAppDeployments ? svgCheck + ' 允许' : svgXMark + ' 禁止'}</span></div>
                <div class="detail-item"><span class="detail-label">沙盒部署:</span><span class="detail-value">${usageInfo.planInfo.defaultTeamConfig.allowSandboxAppDeployments ? svgCheck + ' 允许' : svgXMark + ' 禁止'}</span></div>
                <div class="detail-item"><span class="detail-label">竞技场模式:</span><span class="detail-value">${usageInfo.planInfo.defaultTeamConfig.allowArenaMode ? svgCheck + ' 允许' : svgXMark + ' 禁止'}</span></div>
                <div class="detail-item"><span class="detail-label">安全检查(Lifeguard):</span><span class="detail-value">${usageInfo.planInfo.defaultTeamConfig.disableLifeguard ? svgWarn + ' 已禁用' : svgCheck + ' 启用'}</span></div>
                <div class="detail-item"><span class="detail-label">每日新建站点:</span><span class="detail-value">${usageInfo.planInfo.defaultTeamConfig.maxNewSitesPerDay || '-'} 个</span></div>
                <div class="detail-item"><span class="detail-label">代码共享:</span><span class="detail-value">${usageInfo.planInfo.defaultTeamConfig.allowCodemapSharing || '-'}</span></div>
              </div>
            </div>
            ` : ''}

            ${usageInfo.planInfo.cascadeAllowedModelsConfig && usageInfo.planInfo.cascadeAllowedModelsConfig.length > 0 ? `
            <div class="detail-section">
              <h3 style="margin: 0 0 12px 0; font-size: 16px; color: #1d1d1f;">${svgBot}支持的模型 (${usageInfo.planInfo.cascadeAllowedModelsConfig.filter(m => m.modelOrAlias).length}个)</h3>
              <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 4px;">
                ${usageInfo.planInfo.cascadeAllowedModelsConfig
            .filter(m => m.modelOrAlias)
            .map(m => {
              const name = (m.modelOrAlias.model || m.modelOrAlias.alias || '').replace('MODEL_', '').replace(/_/g, ' ');
              const multiplier = m.creditMultiplier;
              const isBYOK = name.includes('BYOK');
              const badgeColor = isBYOK ? '#007aff' : multiplier <= 0.5 ? '#34c759' : multiplier >= 2 ? '#ff3b30' : multiplier >= 1.25 ? '#ff9500' : '#86868b';
              const badge = isBYOK ? 'Key' : multiplier !== undefined ? multiplier + 'x' : '-';
              return '<div style="display:flex;align-items:center;justify-content:space-between;padding:3px 8px;background:rgba(255,255,255,0.6);border:1px solid rgba(0,0,0,0.06);border-radius:5px;font-size:11px;"><span style="color:#1d1d1f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + name + '</span><span style="margin-left:6px;padding:1px 6px;border-radius:3px;font-size:9px;font-weight:600;color:#fff;background:' + badgeColor + ';flex-shrink:0;">' + badge + '</span></div>';
            }).join('')}
              </div>
            </div>
            ` : ''}
            ` : ''}
            ` : ''}
            
            ${account.apiKey ? `
            <div class="detail-section">
              <h3 style="margin: 0 0 12px 0; font-size: 16px; color: #1d1d1f;">API 信息</h3>
              <div class="detail-grid">
                <div class="detail-item" style="grid-column: 1 / -1;"><span class="detail-label">API Key:</span><span class="detail-value" style="font-family: monospace; font-size: 12px; word-break: break-all;">${account.apiKey}</span></div>
                <div class="detail-item" style="grid-column: 1 / -1;"><span class="detail-label">API Server:</span><span class="detail-value" style="font-size: 12px;">${account.apiServerUrl || '-'}</span></div>
                <div class="detail-item" style="grid-column: 1 / -1;"><span class="detail-label">Refresh Token:</span><span class="detail-value" style="font-family: monospace; font-size: 12px; word-break: break-all;">${account.refreshToken || '-'}</span></div>
              </div>
            </div>
            ` : ''}
            
            <div class="detail-section">
              <h3 style="margin: 0 0 12px 0; font-size: 16px; color: #1d1d1f;">完整 JSON 数据</h3>
              <pre style="background: #f5f5f7; padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 12px; margin: 0;">${JSON.stringify(account, null, 2)}</pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML('beforeend', modalHTML);
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
};

// 查看账号详情
window.viewAccountDetails = function (event) {
  event.stopPropagation();
  const accountData = event.currentTarget.getAttribute('data-account');
  console.log('查看详情被点击，账号数据:', accountData);

  if (!accountData) {
    console.error('无法获取账号数据');
    showCustomAlert('无法获取账号信息', 'error');
    return;
  }

  try {
    const account = JSON.parse(accountData.replace(/&apos;/g, "'"));
    console.log('解析后的账号:', account);

    if (typeof showAccountDetailsModal === 'function') {
      showAccountDetailsModal(account);
    } else {
      console.error('showAccountDetailsModal 函数未定义');
      showCustomAlert('查看详情功能未加载', 'error');
    }
  } catch (error) {
    console.error('解析账号数据失败:', error);
    showCustomAlert('解析账号数据失败: ' + error.message, 'error');
  }
};

// 刷新账号信息（Shift+点击 = 强制刷新，跳过缓存）
window.refreshAccountInfo = async function (event) {
  event.stopPropagation();
  const btn = event.currentTarget;
  const accountData = btn.getAttribute('data-account');
  if (!accountData) return;

  const account = JSON.parse(accountData);
  const forceRefresh = event.shiftKey; // 按住 Shift 键强制刷新

  // 显示加载状态
  btn.disabled = true;
  const icon = btn.querySelector('i');
  if (icon) {
    icon.style.animation = 'spin 1s linear infinite';
  }

  try {
    const result = await window.ipcRenderer.invoke('refresh-account-credits', account, { force: forceRefresh });
    if (result.success) {
      // 仅在非缓存情况下才重新加载列表（缓存数据没有变化）
      if (!result.cached) {
        if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
          await AccountManager.loadAccounts();
        }
      }

      // 构造提示信息
      const dailyQuota = result.dailyQuotaRemainingPercent !== undefined ? result.dailyQuotaRemainingPercent + '%' : '-';
      const weeklyQuota = result.weeklyQuotaRemainingPercent !== undefined ? result.weeklyQuotaRemainingPercent + '%' : '-';
      const cacheNote = result.cached ? '\n\n💡 数据来自缓存，按住 Shift+点击 可强制刷新' : '';
      showCustomAlert(`账号信息刷新成功！\n\n订阅类型: ${result.subscriptionType || '-'}\n日配额剩余: ${dailyQuota}\n周配额剩余: ${weeklyQuota}${cacheNote}`, 'success');
    } else {
      showCustomAlert('刷新失败: ' + (result.error || '未知错误'), 'error');
    }
  } catch (error) {
    console.error('刷新账号信息失败:', error);
    showCustomAlert('刷新失败: ' + error.message, 'error');
  } finally {
    if (icon) {
      icon.style.animation = '';
    }
    btn.disabled = false;
  }
};

// 切换账号
window.switchAccount = async function (event) {
  event.stopPropagation();
  const btn = event.currentTarget;
  const accountId = btn.getAttribute('data-id');
  const email = btn.getAttribute('data-email');

  const shouldContinue = await showCustomConfirm(
    `确定切换到账号：${email} 吗？\n\n这将自动登录到 Windsurf 并使用该账号。`,
    '切换账号'
  );

  if (!shouldContinue) return;

  try {
    // 获取完整的账号信息（包括 refreshToken, apiKey 等）
    const accountsResult = await window.ipcRenderer.invoke('get-accounts');
    if (!accountsResult.success || !accountsResult.accounts) {
      showCustomAlert('获取账号信息失败', 'error');
      return;
    }

    const account = accountsResult.accounts.find(acc => acc.id === accountId || acc.email === email);
    if (!account) {
      showCustomAlert('未找到账号信息', 'error');
      return;
    }

    const result = await window.ipcRenderer.invoke('switch-account', account);
    if (result.success) {
      showCustomAlert(`切换成功！\n已切换到账号：${email}`, 'success');
    } else {
      showCustomAlert(`切换失败：${result.error || '未知错误'}`, 'error');
      // 路径未找到：自动引导用户手选 Windsurf.exe（保存后下次切号走 customWindsurfPath 兑底）
      if (result.needsPathSelection && window.AccountManager && typeof window.AccountManager.showWindsurfPathModal === 'function') {
        setTimeout(() => window.AccountManager.showWindsurfPathModal(), 600);
      }
    }
  } catch (error) {
    console.error('切换账号失败:', error);
    showCustomAlert(`切换失败：${error.message}`, 'error');
  }
};

// 导出单个账号 - JSON 格式，包含完整信息
window.exportSingleAccount = async function (event) {
  event.stopPropagation();
  const btn = event.currentTarget;
  const accountData = btn.getAttribute('data-account');

  if (!accountData) {
    showCustomAlert('无法获取账号信息', 'error');
    return;
  }

  try {
    // 解析账号数据
    const account = JSON.parse(accountData.replace(/&apos;/g, "'"));

    // 准备导出数据（JSON 格式，包含所有信息）
    const exportData = {
      id: account.id,
      email: account.email,
      password: account.password,
      apiKey: account.apiKey || '',
      type: account.type || '',
      credits: account.credits,
      usage: account.usage,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      tokenUpdatedAt: account.tokenUpdatedAt,
      refreshToken: account.refreshToken || '',
      accessToken: account.accessToken || ''
    };

    // 转换为 JSON 字符串
    const content = JSON.stringify(exportData, null, 2);

    // 生成安全的文件名（移除所有不安全字符，兼容 Windows 和 macOS）
    const safeEmail = account.email
      .replace(/[<>:"\/\\|?*]/g, '_')  // 移除 Windows 不允许的字符
      .replace(/@/g, '_at_')            // 替换 @ 符号
      .replace(/\./g, '_');             // 替换点号

    const filename = `${safeEmail}.json`;

    console.log(`📤 导出单个账号 (JSON): ${account.email}, 文件名: ${filename}`);

    const result = await window.ipcRenderer.invoke('save-file', {
      content: content,
      filename: filename,
      filters: [
        { name: 'JSON 文件', extensions: ['json'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });

    if (result.success) {
      console.log(`✅ 账号导出成功: ${result.filePath}`);
      showCustomAlert(`账号导出成功！\n\n文件已保存到：\n${result.filePath}`, 'success');
    } else if (result.error !== '用户取消了保存操作') {
      console.error('导出失败:', result.error);
      showCustomAlert('导出失败: ' + result.error, 'error');
    }
  } catch (error) {
    console.error('导出账号失败:', error);
    showCustomAlert('导出失败: ' + error.message, 'error');
  }
};

// 删除账号
window.deleteAccount = async function (event) {
  event.stopPropagation();
  const btn = event.currentTarget;
  const id = btn.getAttribute('data-id');
  const email = btn.getAttribute('data-email');

  const shouldContinue = await showCustomConfirm(
    `确定删除账号：${email} 吗？`,
    '删除账号'
  );

  if (!shouldContinue) return;

  const result = await window.ipcRenderer.invoke('delete-account', id);
  if (result.success) {
    if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
      AccountManager.loadAccounts();
    }
    showCustomAlert('账号删除成功！', 'success');
  } else {
    showCustomAlert('删除失败: ' + result.error, 'error');
  }
}

/* 以下函数已迁移到 js/accountManager.js
function showAddAccountForm() {
  const modal = document.getElementById('addAccountModal');
  if (modal) {
    modal.classList.add('active');
    // 初始化Lucide图标
    setTimeout(() => {
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    }, 0);
  }
}

function hideAddAccountForm() {
  const modal = document.getElementById('addAccountModal');
  if (modal) modal.classList.remove('active');
  
  // 清空输入框（安全检查）
  const emailInput = document.getElementById('manualEmail');
  const passwordInput = document.getElementById('manualPassword');
  if (emailInput) emailInput.value = '';
  if (passwordInput) passwordInput.value = '';
}

async function addManualAccount() {
  const email = document.getElementById('manualEmail').value;
  const password = document.getElementById('manualPassword').value;
  
  if (!email || !password) {
    alert(t('pleaseCompleteInfo'));
    return;
  }
  
  const result = await window.ipcRenderer.invoke('add-account', { email, password });
  
  if (result.success) {
    alert(t('addSuccess'));
    hideAddAccountForm();
    loadAccounts();
  } else {
    alert(t('addFailed') + ': ' + result.error);
  }
}
*/

// ==================== 导入账号 ====================

async function showImportAccountForm() {
  // 创建自定义弹窗显示格式说明
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay active';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog modern-modal';
  // 限制弹窗最大高度，使用 flex 布局让 body 可滚动
  dialog.style.cssText = 'max-width: 600px; max-height: 90vh; display: flex; flex-direction: column; overflow: hidden;';

  dialog.innerHTML = `
    <div class="modern-modal-header" style="flex-shrink: 0;">
      <div class="modal-title-row">
        <i data-lucide="upload" style="width: 24px; height: 24px; color: #007aff;"></i>
        <h3 class="modal-title">导入账号</h3>
      </div>
      <button class="modal-close-btn" onclick="this.closest('.modal-overlay').remove()">
        <i data-lucide="x" style="width: 20px; height: 20px;"></i>
      </button>
    </div>
    <div class="modern-modal-body" style="flex: 1; overflow-y: auto; overflow-x: hidden; min-height: 0;">
      <!-- 选择分组（动态渲染，复用 AccountManager 通用分组选择器） -->
      <div style="margin-bottom: 16px;">
        <label style="display: block; font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">选择分组</label>
        <div id="importGroupSelectContainer"></div>
      </div>

      <!-- 粘贴导入区域（默认入口，避免被强制弹文件选择器） -->
      <div style="margin-bottom: 16px;">
        <label style="display: block; font-size: 13px; font-weight: 600; color: #1d1d1f; margin-bottom: 8px;">
          直接粘贴账号内容
        </label>
        <textarea id="importPasteTextarea"
          placeholder="在这里粘贴账号内容，支持「导出账号」的纯文本格式或 JSON 数组格式，粘贴后点击下方「粘贴导入」即可"
          style="width: 100%; min-height: 160px; padding: 12px; border: 1px solid #e5e5ea; border-radius: 8px; font-size: 13px; font-family: 'Monaco', 'Menlo', monospace; resize: vertical; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); backdrop-filter: blur(8px);"></textarea>
        <div style="font-size: 12px; color: #86868b; margin-top: 6px;">
          不想粘贴？也可以点击下方「选择文件」从 .txt / .json 文件导入。
        </div>
      </div>

      <!-- 折叠的格式说明，避免占据主要视线 -->
      <details style="margin-bottom: 16px;">
        <summary style="cursor: pointer; font-size: 13px; font-weight: 600; color: #1d1d1f; padding: 8px 0;">查看支持的格式说明与示例</summary>
        <div style="margin-top: 12px;">
          <p style="font-size: 13px; color: #1d1d1f; margin-bottom: 16px;">支持两种格式（粘贴或文件均可）：</p>

          <div style="margin-bottom: 16px;">
            <div style="font-size: 13px; font-weight: 600; color: #007aff; margin-bottom: 8px;">格式一：纯文本格式（与导出账号一致）</div>
            <ul style="list-style: none; padding: 0; margin: 0 0 0 16px; font-size: 12px; color: #6e6e73; line-height: 1.8;">
              <li style="margin-bottom: 4px;">• 每个账号包含：账号序号、邮箱、姓名、密码、API密钥</li>
              <li style="margin-bottom: 4px;">• 账号之间用空行分隔</li>
            </ul>
          </div>

          <div style="margin-bottom: 16px;">
            <div style="font-size: 13px; font-weight: 600; color: #007aff; margin-bottom: 8px;">格式二：JSON 格式</div>
            <ul style="list-style: none; padding: 0; margin: 0 0 0 16px; font-size: 12px; color: #6e6e73; line-height: 1.8;">
              <li style="margin-bottom: 4px;">• JSON 根节点必须为数组</li>
              <li style="margin-bottom: 4px;">• 每个账号对象需包含：email（必填）、password（必填）、apiKey（可选）</li>
            </ul>
          </div>

          <div style="background: #f5f5f7; border-radius: 8px; padding: 16px;">
            <div style="font-size: 12px; font-weight: 600; color: #6e6e73; margin-bottom: 8px;">纯文本格式示例：</div>
            <pre style="background: #ffffff; border: 1px solid #e5e5ea; border-radius: 6px; padding: 12px; margin: 0 0 12px 0; font-size: 11px; color: #1d1d1f; overflow-x: auto; font-family: 'Monaco', 'Menlo', monospace;">账号 1:
邮箱: user@example.com
姓名: 张三
密码: password123
API密钥: token_here

账号 2:
邮箱: user2@example.com
姓名: 李四
密码: password456
API密钥: token_here2</pre>

            <div style="font-size: 12px; font-weight: 600; color: #6e6e73; margin-bottom: 8px; margin-top: 16px;">JSON 格式示例：</div>
            <pre style="background: #ffffff; border: 1px solid #e5e5ea; border-radius: 6px; padding: 12px; margin: 0; font-size: 11px; color: #1d1d1f; overflow-x: auto; font-family: 'Monaco', 'Menlo', monospace;">[
  {
    "email": "user@example.com",
    "password": "password123",
    "apiKey": "token_here"
  }
]</pre>
          </div>
        </div>
      </details>

      <div class="form-tip" style="background: #e3f2fd; border-color: #90caf9; color: #1976d2;">
        <i data-lucide="info" style="width: 16px; height: 16px; flex-shrink: 0;"></i>
        <span>导入时会自动识别格式，重复账号会被跳过。</span>
      </div>
    </div>
    <div class="modern-modal-footer" style="flex-shrink: 0;">
      <button class="btn btn-secondary" onclick="this.closest('.modal-overlay').remove()">
        <i data-lucide="x" style="width: 16px; height: 16px;"></i>
        取消
      </button>
      <button class="btn btn-secondary" id="selectImportFileBtn">
        <i data-lucide="folder-open" style="width: 16px; height: 16px;"></i>
        选择文件
      </button>
      <button class="btn btn-primary" id="pasteImportBtn">
        <i data-lucide="clipboard-paste" style="width: 16px; height: 16px;"></i>
        粘贴导入
      </button>
    </div>
  `;

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  // 初始化图标
  if (window.lucide) {
    lucide.createIcons();
  }

  // 渲染分组选择器（复用 AccountManager 通用实现，同时带 + 新建分组按钮）
  if (typeof AccountManager !== 'undefined' && typeof AccountManager._renderGroupSelectorInto === 'function') {
    AccountManager._renderGroupSelectorInto('importGroupSelectContainer', 'import', { withAddButton: true })
      .catch(err => console.warn('[导入账号] 渲染分组选择器失败:', err && err.message));
  }

  // 小工具：从当前弹窗读取选中的分组（默认分组兜底）
  const readSelectedImportGroup = () => {
    const groupInput = document.getElementById('importGroupSelect');
    return groupInput && groupInput.value ? groupInput.value : '默认分组';
  };

  // 自动聚焦到粘贴框，方便用户直接 Cmd/Ctrl + V
  setTimeout(() => {
    const textarea = document.getElementById('importPasteTextarea');
    if (textarea) textarea.focus();
  }, 50);

  // 粘贴导入：读取 textarea 内容，走自动识别格式分支
  document.getElementById('pasteImportBtn').onclick = () => {
    const textarea = document.getElementById('importPasteTextarea');
    const content = textarea ? textarea.value : '';
    if (!content || !content.trim()) {
      showCustomAlert('粘贴框是空的，请先粘贴账号内容，或点击「选择文件」从文件导入', 'warning');
      if (textarea) textarea.focus();
      return;
    }
    // 在关闭弹窗前读取选中分组，避免 DOM 销毁后读不到
    const selectedGroup = readSelectedImportGroup();
    overlay.remove();
    // 用不带扩展名的 filename 让 processImportFile 走自动识别分支
    processImportFile(content, 'pasted-content', selectedGroup);
  };

  // 选择文件：保留原有从本地文件导入的入口
  document.getElementById('selectImportFileBtn').onclick = () => {
    // 同样在弹窗销毁前拿到分组，一起带进后续流程
    const selectedGroup = readSelectedImportGroup();
    overlay.remove();
    selectImportFile(selectedGroup);
  };

  // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
  bindSafeOverlayClose(overlay, () => overlay.remove());
}

function selectImportFile(targetGroup) {
  // 从弹窗传进来的选中分组，为空则兜底为「默认分组」
  const groupForImport = targetGroup || '默认分组';

  // 创建隐藏的文件选择input（跨平台兼容）
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  // 支持 .txt 和 .json 两种格式
  fileInput.accept = '.txt,.json,text/plain,application/json';
  fileInput.style.display = 'none';

  fileInput.onchange = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    // 验证文件类型
    const fileName = file.name.toLowerCase();
    if (!fileName.endsWith('.txt') && !fileName.endsWith('.json')) {
      showCustomAlert('请选择 .txt 或 .json 格式文件', 'error');
      return;
    }

    // 验证文件大小（限制为 10MB）
    const maxSize = 10 * 1024 * 1024; // 10MB
    if (file.size > maxSize) {
      showCustomAlert('文件过大，请选择小于 10MB 的文件', 'error');
      return;
    }

    // 读取文件内容（使用 UTF-8 编码，兼容 Windows 和 macOS）
    const reader = new FileReader();

    reader.onerror = function () {
      showCustomAlert('文件读取失败，请检查文件是否损坏或权限是否正确', 'error');
    };

    reader.onload = async function (e) {
      try {
        const content = e.target.result;
        await processImportFile(content, file.name, groupForImport);
      } catch (error) {
        console.error('处理文件失败:', error);
        showCustomAlert(`处理文件失败: ${error.message}`, 'error');
      }
    };

    // 使用 UTF-8 编码读取（跨平台兼容）
    reader.readAsText(file, 'utf-8');
  };

  document.body.appendChild(fileInput);
  fileInput.click();
  document.body.removeChild(fileInput);
}

/**
 * 解析纯文本格式的账号数据（与导出格式一致）
 * 格式：
 * 账号 1:
 * 邮箱: xxx
 * 姓名: xxx
 * 密码: xxx
 * API密钥: xxx
 */
function parseTextFormat(content) {
  const accounts = [];
  const errors = [];

  // 移除 BOM 标记（如果存在，兼容 Windows 记事本保存的文件）
  const cleanContent = content.replace(/^\uFEFF/, '');

  // 按 "账号 X:" 分割账号块，或按空行分割
  // 先尝试按 "账号" 关键字分割
  const accountBlocks = [];
  const lines = cleanContent.split('\n');
  let currentBlock = [];

  lines.forEach((line, index) => {
    const trimmedLine = line.trim();

    // 检测账号块开始（"账号 X:" 格式）
    if (trimmedLine.match(/^账号\s*\d+\s*[:：]/)) {
      // 如果当前块有内容，先保存
      if (currentBlock.length > 0) {
        accountBlocks.push(currentBlock.join('\n'));
        currentBlock = [];
      }
      currentBlock.push(trimmedLine);
    } else if (trimmedLine === '') {
      // 空行：如果当前块有内容且下一个非空行不是账号开头，则结束当前块
      if (currentBlock.length > 0) {
        // 检查后续是否有账号开头
        let hasNextAccount = false;
        for (let i = index + 1; i < lines.length; i++) {
          const nextLine = lines[i].trim();
          if (nextLine === '') continue;
          if (nextLine.match(/^账号\s*\d+\s*[:：]/)) {
            hasNextAccount = true;
            break;
          }
          break; // 遇到非空行但不是账号开头，停止检查
        }

        if (hasNextAccount) {
          accountBlocks.push(currentBlock.join('\n'));
          currentBlock = [];
        }
      }
    } else if (currentBlock.length > 0 || trimmedLine.match(/^(邮箱|密码|API[_\s]*密钥)\s*[:：]/i)) {
      // 如果是字段行，添加到当前块
      currentBlock.push(trimmedLine);
    }
  });

  // 添加最后一个块
  if (currentBlock.length > 0) {
    accountBlocks.push(currentBlock.join('\n'));
  }

  // 如果没有按账号分割成功，尝试按空行分割
  if (accountBlocks.length === 0) {
    const blocksByEmptyLine = cleanContent.split(/\n\s*\n/).filter(block => block.trim());
    accountBlocks.push(...blocksByEmptyLine);
  }

  // 解析每个账号块
  accountBlocks.forEach((block, blockIndex) => {
    const blockLines = block.split('\n').map(line => line.trim()).filter(line => line);

    if (blockLines.length === 0) return;

    let email = '';
    let password = '';
    let apiKey = '';

    blockLines.forEach(line => {
      // 匹配 "邮箱: xxx" 格式（支持中英文冒号）
      const emailMatch = line.match(/^邮箱\s*[:：]\s*(.+)$/i);
      if (emailMatch) {
        email = emailMatch[1].trim();
        return;
      }

      // 匹配 "密码: xxx" 格式
      const passwordMatch = line.match(/^密码\s*[:：]\s*(.+)$/i);
      if (passwordMatch) {
        password = passwordMatch[1].trim();
        return;
      }

      // 匹配 "API密钥: xxx" 格式（支持下划线和空格）
      const apiKeyMatch = line.match(/^API[_\s]*密钥\s*[:：]\s*(.+)$/i);
      if (apiKeyMatch) {
        apiKey = apiKeyMatch[1].trim();
        return;
      }
    });

    // 验证必填字段
    if (!email) {
      errors.push(`第 ${blockIndex + 1} 个账号块缺少邮箱字段`);
      return;
    }

    if (!email.includes('@')) {
      errors.push(`第 ${blockIndex + 1} 个账号块邮箱格式错误：${email}`);
      return;
    }

    if (!password) {
      errors.push(`第 ${blockIndex + 1} 个账号块（${email}）缺少密码字段`);
      return;
    }

    accounts.push({ email, password, apiKey });
  });

  return { accounts, errors };
}

/**
 * 解析 JSON 格式的账号数据
 */
function parseJsonFormat(content) {
  const accounts = [];
  const errors = [];

  let parsed;

  try {
    // 移除 BOM 标记（如果存在，兼容 Windows 记事本保存的文件）
    const cleanContent = content.replace(/^\uFEFF/, '');
    parsed = JSON.parse(cleanContent);
  } catch (e) {
    throw new Error(`JSON 格式错误，无法解析账号数据！\n\n错误详情: ${e.message}`);
  }

  if (!Array.isArray(parsed)) {
    throw new Error('JSON 格式不正确，根节点必须是数组！\n\n请确保文件格式为: [{ "email": "...", "password": "..." }]');
  }

  parsed.forEach((item, index) => {
    if (!item || typeof item !== 'object') {
      errors.push(`第 ${index + 1} 条记录格式错误：不是对象`);
      return;
    }

    const email = (item.email || '').trim();
    const password = (item.password || '').toString();
    const apiKey = item.apiKey || item.token || item.accessToken || '';

    if (!email) {
      errors.push(`第 ${index + 1} 条记录缺少邮箱字段`);
      return;
    }

    if (!email.includes('@')) {
      errors.push(`第 ${index + 1} 条记录邮箱格式错误：${email}`);
      return;
    }

    accounts.push({ email, password, apiKey });
  });

  return { accounts, errors };
}

async function processImportFile(content, filename = 'unknown', targetGroup = '默认分组') {
  if (!content || content.trim() === '') {
    showCustomAlert('文件内容为空，请选择有效的文件！', 'error');
    return;
  }

  // 导入账号使用的分组（为空则兜底）
  const groupForImport = targetGroup || '默认分组';

  console.log(`📥 开始处理导入文件: ${filename} (分组: ${groupForImport})`);

  // 根据文件扩展名判断格式
  const fileName = filename.toLowerCase();
  const isJsonFormat = fileName.endsWith('.json');
  const isTextFormat = fileName.endsWith('.txt');

  let accounts = [];
  let errors = [];

  try {
    if (isJsonFormat) {
      // 解析 JSON 格式
      const result = parseJsonFormat(content);
      accounts = result.accounts;
      errors = result.errors;
    } else if (isTextFormat) {
      // 解析纯文本格式
      const result = parseTextFormat(content);
      accounts = result.accounts;
      errors = result.errors;
    } else {
      // 尝试自动识别格式
      const trimmedContent = content.trim();
      if (trimmedContent.startsWith('[') || trimmedContent.startsWith('{')) {
        // 看起来像 JSON
        try {
          const result = parseJsonFormat(content);
          accounts = result.accounts;
          errors = result.errors;
        } catch (e) {
          // JSON 解析失败，尝试文本格式
          const result = parseTextFormat(content);
          accounts = result.accounts;
          errors = result.errors;
        }
      } else {
        // 尝试文本格式
        const result = parseTextFormat(content);
        accounts = result.accounts;
        errors = result.errors;
      }
    }
  } catch (e) {
    console.error('解析文件错误:', e);
    showCustomAlert(e.message || '文件格式错误，无法解析账号数据！', 'error');
    return;
  }

  if (accounts.length === 0) {
    // ========== 万法识号 v2.7 兜底 ==========
    // 原"导出账号格式 / JSON 数组"解析为空时，再用万法识号尝试一次
    // 兼容 email:password / token / 微信发货消息原文 / 多行混合等任意格式
    if (typeof window !== 'undefined' && window.AccountTextParser
        && typeof importOpusCdkeysToAccountManager === 'function') {
      try {
        const omni = window.AccountTextParser.parseAccountText(content);
        if ((omni.accounts && omni.accounts.length > 0) || (omni.tokens && omni.tokens.length > 0)) {
          console.log(`[导入账号·万法识号兜底] 解析: ${omni.accounts.length} 账号 + ${omni.tokens.length} token`);
          showCustomAlert(`已用万法识号识别 ${omni.accounts.length} 账号 + ${omni.tokens.length} token，正在入库...`, 'info');
          // 复用左下角购买的 helper 完成 add-account + auto-login-and-refresh
          const result = await importOpusCdkeysToAccountManager([content], groupForImport);
          const ok = (result.successCount || 0) + (result.updatedCount || 0);
          const fail = result.failCount || 0;
          const nonAcc = result.nonAccountCount || 0;
          if (ok > 0 && fail === 0) {
            const parts = [];
            if (result.successCount > 0) parts.push(`${result.successCount} 新增`);
            if (result.updatedCount > 0) parts.push(`${result.updatedCount} 更新`);
            showCustomAlert(`✓ 已入库 ${ok} 个账号（${parts.join('、')}）`, 'success');
          } else if (ok > 0 && fail > 0) {
            showCustomAlert(`⚠ 入库 ${ok} 个，失败 ${fail} 个`, 'warning');
          } else if (ok === 0 && fail > 0) {
            showCustomAlert(`✗ 入库失败 ${fail} 个`, 'error');
          } else if (nonAcc > 0) {
            showCustomAlert(`收到 ${nonAcc} 个非账号格式（激活码/链接），未入库`, 'info');
          }
          if (typeof loadAccounts === 'function') {
            try { await loadAccounts(); } catch (_) {}
          }
          return;
        }
      } catch (omniErr) {
        console.warn('[导入账号·万法识号兜底] 异常:', omniErr && omniErr.message);
      }
    }

    showCustomAlert('没有有效的账号数据！', 'error');
    return;
  }

  // 获取现有账号列表进行重复检测
  const existingAccountsResult = await window.ipcRenderer.invoke('get-accounts');
  const existingEmails = new Set();

  if (existingAccountsResult.success && existingAccountsResult.accounts) {
    existingAccountsResult.accounts.forEach(acc => {
      existingEmails.add(acc.email.toLowerCase());
    });
  }

  // 检测重复账号
  const duplicateAccounts = [];
  const newAccounts = [];

  accounts.forEach(account => {
    if (existingEmails.has(account.email.toLowerCase())) {
      duplicateAccounts.push(account.email);
    } else {
      newAccounts.push(account);
    }
  });

  // 显示确认信息
  let confirmMsg = '';
  if (newAccounts.length > 0) {
    confirmMsg += `准备导入 ${newAccounts.length} 个新账号`;
  }

  if (duplicateAccounts.length > 0) {
    confirmMsg += `\n跳过 ${duplicateAccounts.length} 个重复账号：\n`;
    confirmMsg += duplicateAccounts.slice(0, 5).join('\n');
    if (duplicateAccounts.length > 5) {
      confirmMsg += `\n... 还有 ${duplicateAccounts.length - 5} 个`;
    }
  }

  if (errors.length > 0) {
    confirmMsg += `\n跳过 ${errors.length} 个格式错误行`;
  }

  if (newAccounts.length === 0) {
    showCustomAlert('没有新账号需要导入！所有账号都已存在。', 'warning');
    return;
  }

  confirmMsg += '\n\n确定要导入吗？';

  const shouldContinue = await showCustomConfirm(confirmMsg, '确认导入');
  if (!shouldContinue) return;

  // 更新要导入的账号列表（只导入新账号）
  const accountsToImport = newAccounts;

  // 批量导入
  let successCount = 0;
  let failCount = 0;
  const failDetails = [];

  for (const account of accountsToImport) {
    // 把选中的分组带入导入（主进程 add-account 会自动创建不存在的分组）
    const result = await window.ipcRenderer.invoke('add-account', { ...account, group: groupForImport });
    if (result.success) {
      successCount++;

      // 自动获取 Token（静默执行，失败不影响导入结果）
      try {
        const addedAccount = result.account;
        await window.ipcRenderer.invoke('auto-login-and-refresh', {
          email: addedAccount.email,
          password: addedAccount.password || account.password,
          accountId: addedAccount.id
        });
      } catch (tokenError) {
        console.warn(`[导入] ${account.email} Token 获取失败:`, tokenError.message);
      }
    } else {
      failCount++;
      failDetails.push(`${account.email}: ${result.error}`);
    }
  }

  // 显示结果
  let resultMsg = `导入完成！\n\n`;
  resultMsg += `✓ 成功导入: ${successCount} 个\n`;

  if (failCount > 0) {
    resultMsg += `✗ 导入失败: ${failCount} 个\n`;
  }

  if (duplicateAccounts.length > 0) {
    resultMsg += `⊘ 跳过重复: ${duplicateAccounts.length} 个\n`;
  }

  if (errors.length > 0) {
    resultMsg += `⚠ 格式错误: ${errors.length} 行\n`;
  }

  if (failDetails.length > 0 && failDetails.length <= 5) {
    resultMsg += `\n失败详情:\n`;
    failDetails.forEach(detail => {
      resultMsg += `• ${detail}\n`;
    });
  }

  showImportResultDialog(resultMsg, successCount, failCount, duplicateAccounts.length, errors.length);

  // 刷新账号列表
  if (successCount > 0) {
    if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
      AccountManager.loadAccounts();
    }
  }
}

function showImportResultDialog(message, successCount, failCount, duplicateCount, errorCount) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay active';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog modern-modal';
  dialog.style.maxWidth = '500px';

  let iconHtml = '';
  let iconColor = '';
  let titleText = '';

  if (failCount === 0 && errorCount === 0 && duplicateCount === 0) {
    iconHtml = '<i data-lucide="check-circle" style="width: 48px; height: 48px; color: #34c759;"></i>';
    titleText = '导入成功';
  } else if (successCount > 0) {
    iconHtml = '<i data-lucide="alert-circle" style="width: 48px; height: 48px; color: #ff9500;"></i>';
    titleText = '导入完成（部分成功）';
  } else {
    iconHtml = '<i data-lucide="x-circle" style="width: 48px; height: 48px; color: #ff3b30;"></i>';
    titleText = '导入失败';
  }

  dialog.innerHTML = `
    <div class="modern-modal-header">
      <div class="modal-title-row">
        ${iconHtml}
        <h3 class="modal-title">${titleText}</h3>
      </div>
      <button class="modal-close-btn" onclick="this.closest('.modal-overlay').remove()">
        <i data-lucide="x" style="width: 20px; height: 20px;"></i>
      </button>
    </div>
    <div class="modern-modal-body">
      <div style="white-space: pre-line; font-size: 13px; line-height: 1.8; color: #1d1d1f;">${message}</div>
    </div>
    <div class="modern-modal-footer">
      <button class="btn btn-primary" onclick="this.closest('.modal-overlay').remove()">
        <i data-lucide="check" style="width: 16px; height: 16px;"></i>
        确定
      </button>
    </div>
  `;

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  // 初始化图标
  if (window.lucide) {
    lucide.createIcons();
  }

  // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
  bindSafeOverlayClose(overlay, () => overlay.remove());
}

function showCustomAlert(message, type = 'info', buttonText = '确定', onClose = null) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay active';
  // 设置高 z-index 确保弹窗能置顶显示（高于购买弹窗的 10000）
  overlay.style.zIndex = '10003';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog modern-modal';
  dialog.style.maxWidth = '400px';

  let iconHtml = '';
  let titleText = '';

  switch (type) {
    case 'success':
      iconHtml = '<i data-lucide="check-circle" style="width: 24px; height: 24px; color: #34c759;"></i>';
      titleText = '成功';
      break;
    case 'error':
      iconHtml = '<i data-lucide="x-circle" style="width: 24px; height: 24px; color: #ff3b30;"></i>';
      titleText = '错误';
      break;
    case 'warning':
      iconHtml = '<i data-lucide="alert-triangle" style="width: 24px; height: 24px; color: #ff9500;"></i>';
      titleText = '警告';
      break;
    default:
      iconHtml = '<i data-lucide="info" style="width: 24px; height: 24px; color: #007aff;"></i>';
      titleText = '提示';
  }

  // 关闭弹窗的函数
  const closeModal = () => {
    overlay.remove();
    // 如果提供了回调函数，在弹窗关闭后调用
    if (typeof onClose === 'function') {
      onClose();
    }
  };

  // 支持多按钮模式：第三个参数为数组 [{text, action}, ...] 时生成多个按钮
  const isMultiButton = Array.isArray(buttonText);
  let footerHtml = '';
  if (isMultiButton) {
    footerHtml = buttonText.map((btn, i) => {
      const btnClass = i === buttonText.length - 1 ? 'btn btn-primary' : 'btn btn-secondary';
      return `<button class="${btnClass}" data-btn-index="${i}">${btn.text || '确定'}</button>`;
    }).join('\n      ');
  } else {
    footerHtml = `<button class="btn btn-primary">
        <i data-lucide="check" style="width: 16px; height: 16px;"></i>
        ${buttonText}
      </button>`;
  }

  dialog.innerHTML = `
    <div class="modern-modal-header">
      <div class="modal-title-row">
        ${iconHtml}
        <h3 class="modal-title">${titleText}</h3>
      </div>
      <button class="modal-close-btn">
        <i data-lucide="x" style="width: 20px; height: 20px;"></i>
      </button>
    </div>
    <div class="modern-modal-body">
      <div style="font-size: 13px; line-height: 1.6; color: #1d1d1f;">${message}</div>
    </div>
    <div class="modern-modal-footer" style="display: flex; gap: 8px; justify-content: flex-end;">
      ${footerHtml}
    </div>
  `;

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  // 绑定关闭按钮事件
  const closeBtn = dialog.querySelector('.modal-close-btn');
  if (closeBtn) {
    closeBtn.onclick = closeModal;
  }

  if (isMultiButton) {
    // 多按钮模式：为每个按钮绑定各自的 action 回调
    const btnElements = dialog.querySelectorAll('[data-btn-index]');
    btnElements.forEach((btnEl) => {
      const idx = parseInt(btnEl.getAttribute('data-btn-index'), 10);
      const btnConfig = buttonText[idx];
      btnEl.onclick = () => {
        closeModal();
        if (typeof btnConfig.action === 'function') {
          btnConfig.action();
        }
      };
    });
  } else {
    // 单按钮模式：点击确认按钮关闭弹窗
    const confirmBtn = dialog.querySelector('.btn-primary');
    if (confirmBtn) {
      confirmBtn.onclick = closeModal;
    }
  }

  // 初始化图标
  if (window.lucide) {
    lucide.createIcons();
  }

  // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
  bindSafeOverlayClose(overlay, () => closeModal());
}

// showCustomConfirm 函数已移至 accountManager.js，支持两种调用方式：
// 1. showCustomConfirm({ title, message, subMessage, confirmText, type })
// 2. showCustomConfirm(message, title) - 兼容旧版本

// ==================== 账号选择功能 ====================

function updateSelectedAccounts() {
  // 选中框功能已移除，此函数保留为空以避免错误
}

function selectAllAccounts() {
  // 选中框功能已移除，此函数保留为空以避免错误
}

function deselectAllAccounts() {
  // 选中框功能已移除，此函数保留为空以避免错误
}

// ==================== 导出账号 ====================
// 注意：exportAccounts 和 exportSingleAccount 已迁移到 js/accountManager.js
// 以下代码保留作为备份，实际使用新实现（导出为 JSON 格式）

/* 旧的导出实现（已废弃）
async function exportAccounts() {
  try {
    // 获取所有账号
    const result = await window.ipcRenderer.invoke('get-accounts');
    if (!result.success) {
      showCustomAlert('获取账号列表失败！', 'error');
      return;
    }
    
    const accounts = result.accounts || [];
    
    if (accounts.length === 0) {
      showCustomAlert('没有可导出的账号！', 'warning');
      return;
    }
    
    // 准备导出数据（包含所有完整信息）
    const exportData = accounts.map(account => ({
      id: account.id,
      email: account.email,
      password: account.password,
      apiKey: account.apiKey || '',
      type: account.type || '',
      credits: account.credits,
      usage: account.usage,
      createdAt: account.createdAt,
      updatedAt: account.updatedAt,
      tokenUpdatedAt: account.tokenUpdatedAt,
      refreshToken: account.refreshToken || '',
      accessToken: account.accessToken || ''
    }));
    
    // 使用标准 JSON 格式（跨平台兼容）
    const content = JSON.stringify(exportData, null, 2);
    
    // 生成文件名（移除特殊字符，兼容 Windows 和 macOS）
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hour = String(now.getHours()).padStart(2, '0');
    const minute = String(now.getMinutes()).padStart(2, '0');
    const second = String(now.getSeconds()).padStart(2, '0');
    
    // 文件名格式: Windsurf_Accounts_YYYYMMDD_HHMMSS.json（避免使用中文和特殊字符）
    const filename = `Windsurf_Accounts_${year}${month}${day}_${hour}${minute}${second}.json`;
    
    console.log(`📤 准备导出 ${accounts.length} 个账号，文件名: ${filename}`);
    
    // 使用Electron的dialog保存文件（跨平台兼容）
    const saveResult = await window.ipcRenderer.invoke('save-file', {
      content: content,
      filename: filename,
      filters: [
        { name: 'JSON 文件', extensions: ['json'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    
    if (saveResult.success) {
      console.log(`✅ 导出成功: ${saveResult.filePath}`);
      showCustomAlert(
        `导出成功！\n\n共导出 ${accounts.length} 个账号\n文件已保存到：\n${saveResult.filePath}`,
        'success'
      );
    } else {
      if (saveResult.error !== '用户取消了保存操作') {
        console.error('导出失败:', saveResult.error);
        showCustomAlert(`导出失败：${saveResult.error}`, 'error');
      }
    }
  } catch (error) {
    console.error('导出账号失败:', error);
    showCustomAlert(`导出失败：${error.message}`, 'error');
  }
}

async function deleteAccount(id) {
  const confirmed = await showCustomConfirm({
    title: '删除账号',
    message: '确定要删除这个账号吗？',
    subMessage: '此操作无法撤销！',
    confirmText: '删除',
    type: 'danger'
  });
  if (!confirmed) return;
  
  const result = await window.ipcRenderer.invoke('delete-account', id);
  
  if (result.success) {
    loadAccounts();
  } else {
    showCustomAlert('删除失败: ' + result.error, 'error');
  }
}

async function deleteAllAccounts() {
  // 首先获取所有账号数量
  const result = await window.ipcRenderer.invoke('get-accounts');
  
  if (!result.success || !result.accounts || result.accounts.length === 0) {
    showCustomAlert('没有账号可删除', 'info');
    return;
  }
  
  const accountCount = result.accounts.length;
  
  // 第一次确认
  const firstConfirm = await showCustomConfirm({
    title: '删除全部账号',
    message: `警告：即将删除全部 ${accountCount} 个账号！`,
    subMessage: '此操作不可撤销，确定要继续吗？',
    confirmText: '继续',
    type: 'danger'
  });
  if (!firstConfirm) return;
  
  // 第二次确认（安全措施）
  const finalConfirm = await showCustomConfirm({
    title: '最后确认',
    message: `真的要删除全部 ${accountCount} 个账号吗？`,
    subMessage: '点击确定将永久删除所有账号数据！',
    confirmText: '确定删除',
    type: 'danger'
  });
  if (!finalConfirm) return;
  
  try {
    // 调用删除全部账号的 IPC
    const deleteResult = await window.ipcRenderer.invoke('delete-all-accounts');
    
    if (deleteResult.success) {
      showCustomAlert(`成功删除了 ${accountCount} 个账号`, 'success');
      loadAccounts(); // 刷新列表
    } else {
      showCustomAlert('删除失败：' + deleteResult.error, 'error');
    }
  } catch (error) {
    showCustomAlert('删除失败：' + error.message, 'error');
  }
}
*/
// 以上 exportAccounts 和 deleteAllAccounts 已注释，实际使用 js/accountManager.js 中的实现

function toggleDeleteMode() {
  deleteMode = !deleteMode;
  const btn = document.getElementById('deleteModeBtn');
  if (btn) {
    btn.textContent = deleteMode ? '删除账号：开' : '删除账号：关';
    btn.className = deleteMode ? 'btn btn-danger' : 'btn btn-warning';
  }
}

function copyAccount(email, password) {
  const text = `邮箱: ${email}\n密码: ${password}`;

  // 尝试多种复制方法以确保跨平台兼容性
  if (navigator.clipboard && navigator.clipboard.writeText) {
    // 现代浏览器方法
    navigator.clipboard.writeText(text).then(() => {
      showCustomAlert('账号信息已复制到剪贴板！', 'success');
    }).catch(() => {
      // 如果现代方法失败，使用备用方法
      fallbackCopyToClipboard(text);
    });
  } else {
    // 备用方法
    fallbackCopyToClipboard(text);
  }
}

function fallbackCopyToClipboard(text) {
  try {
    // 创建临时文本区域
    const textArea = document.createElement('textarea');
    textArea.value = text;
    textArea.style.position = 'fixed';
    textArea.style.left = '-999999px';
    textArea.style.top = '-999999px';
    document.body.appendChild(textArea);

    // 选择并复制
    textArea.focus();
    textArea.select();

    // 尝试使用execCommand (兼容老版本)
    const successful = document.execCommand('copy');
    document.body.removeChild(textArea);

    if (successful) {
      showCustomAlert('账号信息已复制到剪贴板！', 'success');
    } else {
      // 如果都失败了，使用Electron的clipboard API
      copyWithElectron(text);
    }
  } catch (err) {
    console.error('复制失败:', err);
    copyWithElectron(text);
  }
}

async function copyWithElectron(text) {
  try {
    // 使用Electron的clipboard API
    const result = await window.ipcRenderer.invoke('copy-to-clipboard', text);
    if (result.success) {
      showCustomAlert('账号信息已复制到剪贴板！', 'success');
    } else {
      // 最后的备用方案：显示文本让用户手动复制
      showManualCopyDialog(text);
    }
  } catch (err) {
    console.error('Electron复制失败:', err);
    showManualCopyDialog(text);
  }
}

function showManualCopyDialog(text) {
  // 创建一个模态框显示文本，让用户手动复制
  const modal = document.createElement('div');
  modal.className = 'modal-overlay active';
  modal.innerHTML = `
    <div class="modal-dialog">
      <div class="modal-header">复制账号信息</div>
      <div style="margin: 16px 0;">
        <p style="margin-bottom: 12px; color: #86868b; font-size: 12px;">
          自动复制失败，请手动选择并复制以下内容：
        </p>
        <textarea readonly style="width: 100%; height: 80px; font-family: monospace; font-size: 12px; padding: 8px; border: 1px solid #d2d2d7; border-radius: 6px; resize: none;">${text}</textarea>
      </div>
      <div class="modal-footer">
        <button class="btn btn-primary" onclick="this.closest('.modal-overlay').remove()">确定</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);

  // 自动选择文本
  const textarea = modal.querySelector('textarea');
  setTimeout(() => {
    textarea.focus();
    textarea.select();
  }, 100);
}

// ==================== 切换账号 ====================

async function loadAccountsForSwitch() {
  const result = await window.ipcRenderer.invoke('get-accounts');
  const accounts = result.success ? (result.accounts || []) : [];
  switchAccountsCache = accounts;

  // 初始不选择
  selectedSwitchAccountId = '';
  const selectedEl = document.getElementById('selectedSwitchAccount');
  if (selectedEl) selectedEl.textContent = '未选择账号';

  // 渲染网格
  renderSwitchAccountsGrid();
  renderUsedAccountsGrid();

  // 检测Windsurf配置路径
  await detectWindsurfPaths();
}

// 检测Windsurf配置路径
async function detectWindsurfPaths() {
  const paths = await window.ipcRenderer.invoke('detect-windsurf-paths');

  let html = '<div style="margin-top:20px; padding:15px; background:#f9f9f9; border-radius:6px;">';
  html += '<h4>Windsurf配置路径检测</h4>';
  html += '<div style="font-size:12px; margin-top:10px;">';

  for (const key in paths) {
    const item = paths[key];
    const status = item.exists ? '✓' : '✗';
    const color = item.exists ? '#27ae60' : '#999';
    html += `<div style="margin:5px 0; color:${color};">${status} ${key}: ${item.path}</div>`;
  }

  html += '</div></div>';

  const statusEl = document.getElementById('switchStatus');
  if (statusEl.innerHTML === '') {
    statusEl.innerHTML = html;
  }
}

// 切换账号的日志已经在弹窗中显示，不需要在页面上显示
// 这些监听器已被移除，所有日志都在 switchToAccount 函数创建的弹窗中显示

// 监听错误
window.ipcRenderer.on('switch-error', (event, error) => {
  console.error('收到切换错误:', error);
  const statusEl = document.getElementById('switchStatus');
  if (statusEl) {
    statusEl.innerHTML = `
      <div class="status-message status-error">
        <strong>切换失败：</strong>${error.message}<br><br>
        <details>
          <summary>查看详细错误信息</summary>
          <pre style="margin-top:10px; padding:10px; background:#f5f5f5; border-radius:4px; overflow-x:auto;">${error.stack || error.message}</pre>
        </details>
      </div>
    `;
  }
});

async function switchSelectedAccount() {
  const accountId = selectedSwitchAccountId;

  if (!accountId) {
    showCustomAlert('请选择要切换的账号', 'warning');
    return;
  }

  const confirmed = await showCustomConfirm({
    title: '自动化切换',
    message: '完整自动化切换将关闭并重置 Windsurf，然后启动并完成初始设置',
    subMessage: '确定要继续吗？',
    confirmText: '开始切换',
    type: 'info'
  });
  if (!confirmed) return;

  const accountsResult = await window.ipcRenderer.invoke('get-accounts');
  const accounts = accountsResult.success ? (accountsResult.accounts || []) : [];
  const account = accounts.find(acc => acc.id === accountId);

  const result = await window.ipcRenderer.invoke('switch-account', account);

  const statusEl = document.getElementById('switchStatus');
  if (result.success) {
    // 标记为已使用
    markAccountUsed(accountId);
    // 刷新当前登录账号显示
    await getCurrentAccount();
    statusEl.innerHTML = `
      <div class="status-message status-success">
        <strong>切换成功！</strong><br>
        ${result.message}<br><br>
        <strong>账号信息：</strong><br>
        邮箱: ${result.account.email}<br>
        密码: ${result.account.password}
      </div>
    `;
  } else {
    statusEl.innerHTML = `
      <div class="status-message status-error">
        <strong>切换失败：</strong>${result.error}
      </div>
    `;
    // 路径未找到：自动引导用户手选 Windsurf.exe（保存后下次切号走 customWindsurfPath 兑底）
    if (result.needsPathSelection && window.AccountManager && typeof window.AccountManager.showWindsurfPathModal === 'function') {
      setTimeout(() => window.AccountManager.showWindsurfPathModal(), 600);
    }
  }
}


// 加载当前机器ID
async function loadCurrentMachineId() {
  const machineIdEl = document.getElementById('currentMachineId');

  if (!machineIdEl) return;

  try {
    const result = await window.ipcRenderer.invoke('get-machine-id');

    if (result.success) {
      machineIdEl.innerHTML = `
        <div style="margin-bottom:8px;">
          <strong style="color:#6e6e73;">Device ID:</strong> 
          <span style="color:#007aff;">${result.devDeviceId}</span>
        </div>
        <div style="margin-bottom:8px;">
          <strong style="color:#6e6e73;">SQM ID:</strong> 
          <span style="color:#007aff;">${result.sqmId}</span>
        </div>
        <div>
          <strong style="color:#6e6e73;">Machine ID:</strong> 
          <span style="color:#007aff; word-break:break-all;">${result.machineId}</span>
        </div>
      `;
    } else {
      machineIdEl.textContent = result.machineId || '未安装或未配置';
      machineIdEl.style.color = '#86868b';
    }
  } catch (error) {
    machineIdEl.textContent = '请重启应用以加载此功能';
    machineIdEl.style.color = '#ff9500';
    console.error('获取机器ID失败:', error);
  }
}

// ==================== 配置 ====================

// 仅负责根据 currentConfig 渲染设置界面，不重新从存储加载配置
function renderSettingsFromCurrentConfig() {
  // 域名列表由 DomainManager 管理，不在这里渲染
  // DomainManager.init() 会在切换到设置页面时自动调用
  console.log('📝 渲染设置界面（域名由 DomainManager 管理）');

  // 加载IMAP配置
  const imapHost = document.getElementById('imapHost');
  const imapPort = document.getElementById('imapPort');
  const imapUser = document.getElementById('imapUser');
  const imapPassword = document.getElementById('imapPassword');

  if (currentConfig.emailConfig) {
    // 强制使用 QQ 邮箱 IMAP 配置
    if (imapHost) imapHost.value = 'imap.qq.com';
    if (imapPort) imapPort.value = 993;
    if (imapUser) imapUser.value = currentConfig.emailConfig.user || '';
    if (imapPassword) imapPassword.value = currentConfig.emailConfig.password || '';
  } else {
    // 清空IMAP配置输入框
    if (imapHost) imapHost.value = 'imap.qq.com';
    if (imapPort) imapPort.value = '993';
    if (imapUser) imapUser.value = '';
    if (imapPassword) imapPassword.value = '';
  }

  // 加载密码配置
  const passwordMode = document.getElementById('passwordMode');
  if (passwordMode) {
    passwordMode.value = currentConfig.passwordMode || 'random';
    console.log('📥 密码模式已加载:', passwordMode.value);
  }

  // 加载查询间隔配置
  const queryInterval = document.getElementById('queryInterval');
  if (queryInterval) {
    queryInterval.value = currentConfig.queryInterval || 5;
  }

  // 加载自动刷新启用状态（默认关闭）
  const autoQueryEnabled = document.getElementById('autoQueryEnabled');
  if (autoQueryEnabled) {
    autoQueryEnabled.checked = currentConfig.autoQueryEnabled === true;
  }

  // 加载自动检查更新设置（默认启用）
  const autoCheckUpdates = document.getElementById('autoCheckUpdates');
  if (autoCheckUpdates) {
    autoCheckUpdates.checked = currentConfig.autoCheckUpdates !== false; // 默认启用
    console.log('📥 自动检查更新设置已加载:', autoCheckUpdates.checked);

    // 添加实时保存事件：用户切换开关时立即生效，无需点击保存按钮
    autoCheckUpdates.addEventListener('change', async () => {
      currentConfig.autoCheckUpdates = autoCheckUpdates.checked;
      console.log('🔄 自动检查更新设置已切换:', autoCheckUpdates.checked ? '开启' : '关闭');

      // 保存到 localStorage
      localStorage.setItem('windsurfConfig', JSON.stringify(currentConfig));

      // 保存到配置文件
      try {
        await window.ipcRenderer.invoke('save-windsurf-config', currentConfig);
        console.log('💾 自动检查更新设置已保存');
      } catch (error) {
        console.warn('⚠️ 保存配置失败:', error);
      }

      // 显示提示
      const statusText = autoCheckUpdates.checked ? '已开启自动检查更新' : '已关闭自动检查更新弹窗（强制更新仍会提示）';
      showCenterMessage(statusText, 'success');
    });
  }

  // 无论配置如何，IMAP 服务器和端口统一使用 QQ 邮箱并设为只读
  try {
    if (imapHost) {
      imapHost.value = 'imap.qq.com';
      imapHost.readOnly = true;
    }
    if (imapPort) {
      imapPort.value = '993';
      imapPort.readOnly = true;
    }
  } catch (e) { }
}

// 从配置文件和 localStorage 读取配置到 currentConfig，然后渲染界面
// 优先从配置文件加载，确保 IMAP 配置等能正确恢复
async function loadSettings() {
  console.log('🔄 开始加载设置...');

  // 优先从配置文件（IPC）加载，确保与 init() 函数逻辑一致
  try {
    const result = await window.ipcRenderer.invoke('load-windsurf-config');
    console.log('📦 IPC 配置加载结果:', result);
    if (result.success && result.config) {
      currentConfig = result.config;
      window.currentConfig = currentConfig;
      console.log('✅ 从配置文件加载成功:', currentConfig);
      // 恢复主题和模式，或同步本地缓存到配置
      if (currentConfig.theme) {
          console.log('[主题] 从配置中成功读取到主题:', currentConfig.theme);
          localStorage.setItem('xinghuo_app_theme', currentConfig.theme);
          if (typeof applyTheme === 'function') applyTheme(currentConfig.theme, false);
      } else {
          const localTheme = localStorage.getItem('xinghuo_app_theme');
          if (localTheme) {
              console.log('[主题] 配置中无主题，从本地缓存读取到:', localTheme, '，正在同步到配置...');
              currentConfig.theme = localTheme;
              window.ipcRenderer.invoke('save-windsurf-config', currentConfig)
                .then(() => console.log('[主题] 成功将本地缓存主题同步到配置'))
                .catch(e => console.error('[主题] 同步本地缓存主题失败:', e));
          } else {
              console.log('[主题] 配置与本地缓存均无主题，使用默认值');
          }
      }
      
      if (currentConfig.mode) {
          console.log('[模式] 从配置中成功读取到模式:', currentConfig.mode);
          localStorage.setItem('xinghuo_app_mode', currentConfig.mode);
          if (typeof applyAppMode === 'function') applyAppMode(currentConfig.mode, false);
      } else {
          const localMode = localStorage.getItem('xinghuo_app_mode');
          if (localMode) {
              console.log('[模式] 配置中无模式，从本地缓存读取到:', localMode, '，正在同步到配置...');
              currentConfig.mode = localMode;
              window.ipcRenderer.invoke('save-windsurf-config', currentConfig)
                .then(() => console.log('[模式] 成功将本地缓存模式同步到配置'))
                .catch(e => console.error('[模式] 同步本地缓存模式失败:', e));
          } else {
              console.log('[模式] 配置与本地缓存均无模式，使用默认值');
          }
      }
      // 同步到 localStorage
      localStorage.setItem('windsurfConfig', JSON.stringify(currentConfig));
      console.log('💾 配置已同步到 localStorage');
    } else {
      console.log('⚠️ 配置文件加载失败，尝试从 localStorage 读取');
      // 降级到 localStorage
      const saved = localStorage.getItem('windsurfConfig');
      if (saved) {
        try {
          currentConfig = JSON.parse(saved);
          window.currentConfig = currentConfig;
          console.log('✅ 从 localStorage 加载成功:', currentConfig);
        } catch (error) {
          console.error('❌ 解析 localStorage 配置失败:', error);
          currentConfig = {
            emailDomains: ['example.com'],
            emailConfig: null,
            passwordMode: 'random'
          };
          window.currentConfig = currentConfig;
        }
      } else {
        console.log('⚠️ localStorage 中也没有配置，使用默认配置');
      }
    }
  } catch (error) {
    console.error('❌ 从配置文件加载失败:', error);
    // 降级到 localStorage
    const saved = localStorage.getItem('windsurfConfig');
    if (saved) {
      try {
        currentConfig = JSON.parse(saved);
        window.currentConfig = currentConfig;
        console.log('✅ 降级到 localStorage 成功');
      } catch (parseError) {
        console.error('❌ 解析 localStorage 配置失败:', parseError);
      }
    }
  }

  console.log('🎨 开始渲染设置界面...');
  renderSettingsFromCurrentConfig();
  // 加载密钥信息
  loadKeyInfo();
  // 加载授权状态
  loadMembershipStatus();
  // 延迟绑定密钥相关按钮事件，确保DOM已加载
  setTimeout(() => {
    bindKeyButtons();
    bindUpdateButtons();
  }, 100);
  console.log('✅ 设置界面渲染完成');
}

// ===== 授权管理功能 =====

// 加载授权状态
async function loadMembershipStatus() {
  try {
    // 获取机器码（从主进程获取，因为渲染进程可能无法直接使用os模块）
    const machineIdResult = await window.ipcRenderer.invoke('get-machine-id');
    if (machineIdResult.success) {
      const machineIdEl = document.getElementById('machineIdDisplay');
      if (machineIdEl) {
        machineIdEl.value = machineIdResult.machineId;
      }
    }

    // 获取授权状态
    const result = await window.ipcRenderer.invoke('get-membership-status');
    if (result.success && result.data) {
      const data = result.data;
      const isVip = data.isVip || false;
      const membershipData = data.membershipData || {};

      // 同步会员数据到全局对象，供 index.html 等页面使用
      window.currentMembershipData = membershipData;

      // 判断是否为永久用户
      const isLifetime = membershipData.isLifetime === true ||
        membershipData.is_permanent === true ||
        membershipData.expireDate === '永久';

      // 更新授权类型标识
      const badgeEl = document.getElementById('membershipTypeBadge');
      if (badgeEl) {
        if (isVip) {
          badgeEl.textContent = '高级授权';
          badgeEl.style.background = 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)';
          badgeEl.style.color = '#ffffff';
        } else {
          badgeEl.textContent = '普通用户';
          badgeEl.style.background = '#e2e8f0';
          badgeEl.style.color = '#475569';
        }
      }

      // 控制"激活高级模式"按钮的显示和文字
      // 永久会员隐藏按钮，显示"您已解锁永久高级功能"
      const upgradeBtn = document.getElementById('upgrade-membership-btn');
      if (upgradeBtn) {
        if (isLifetime) {
          // 永久会员：隐藏按钮，显示特殊文本
          upgradeBtn.style.display = 'none';

          // 创建或更新永久会员提示文本
          let lifetimeText = document.getElementById('lifetime-feature-unlocked-text');
          if (!lifetimeText) {
            lifetimeText = document.createElement('span');
            lifetimeText.id = 'lifetime-feature-unlocked-text';
            lifetimeText.style.cssText = 'font-size: 12px; font-weight: 600; color: #15803d; background: linear-gradient(135deg, #dcfce7 0%, #bbf7d0 100%); padding: 6px 12px; border-radius: 8px; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap;';
            lifetimeText.innerHTML = '<i data-lucide="check-circle" style="width: 14px; height: 14px;"></i> 您已解锁永久高级功能';
            upgradeBtn.parentNode.insertBefore(lifetimeText, upgradeBtn);
            // 初始化图标
            if (typeof lucide !== 'undefined') {
              lucide.createIcons();
            }
          }
          lifetimeText.style.display = 'inline-flex';
        } else {
          // 非永久会员：显示按钮
          upgradeBtn.style.display = 'flex';
          upgradeBtn.disabled = false;
          upgradeBtn.style.opacity = '1';
          upgradeBtn.style.cursor = 'pointer';
          upgradeBtn.style.background = 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)';
          upgradeBtn.title = isVip ? '续费授权' : '激活高级模式';

          // 隐藏永久会员提示文本
          const lifetimeText = document.getElementById('lifetime-feature-unlocked-text');
          if (lifetimeText) lifetimeText.style.display = 'none';

          // 更新按钮文字
          const btnSpan = upgradeBtn.querySelector('span');
          if (btnSpan) {
            btnSpan.textContent = isVip ? '续费授权' : '激活高级模式';
          }
          // 更新图标
          const btnIcon = upgradeBtn.querySelector('i');
          if (btnIcon) {
            btnIcon.setAttribute('data-lucide', isVip ? 'arrow-up-circle' : 'crown');
            if (typeof lucide !== 'undefined') {
              lucide.createIcons();
            }
          }
          // 保留点击事件，允许用户续费授权
          upgradeBtn.onclick = showMembershipUpgradeModal;
        }
      }

      // 更新授权信息显示
      const activatedStatusEl = document.getElementById('activatedMembershipStatus');
      const lifetimeNoticeEl = document.getElementById('lifetimeMembershipNotice');
      const membershipInfoEl = document.getElementById('membershipInfo');
      const expireDateEl = document.getElementById('membershipExpireDate');
      const expireDateElOld = document.getElementById('membershipExpireDateOld');

      // 调试日志：输出授权状态信息
      console.log('🔍 授权状态检查:', {
        isVip,
        membershipData,
        hasAuthorized: membershipData.authorized,
        hasExpireDate: membershipData.expireDate
      });

      // 检查是否为高级授权（用于控制功能开关）
      let isVipMember = false;
      if (window.MembershipManager) {
        isVipMember = window.MembershipManager.isVipMember(membershipData);
      } else {
        isVipMember = isVip || (membershipData && membershipData.authorized === true);
      }

      // 更新无感换号开关状态（免费功能，所有用户都可使用）
      const autoSwitchInput = document.getElementById('enableAutoSwitch');
      if (autoSwitchInput) {
        // 保持开关正常显示，不设置禁用样式
        autoSwitchInput.disabled = false;
        const autoSwitchContainer = autoSwitchInput.closest('div[style*="display: flex"]');
        if (autoSwitchContainer) {
          autoSwitchContainer.style.opacity = '1';
          autoSwitchContainer.style.cursor = 'pointer';
          // 保持原始描述文字，不添加提示
          const descEl = autoSwitchContainer.querySelector('div[style*="font-size: 12px"]');
          if (descEl) {
            descEl.textContent = '当账号额度用尽时，自动切换到下一个可用账号';
          }
        }
        // 无感换号为免费功能，不再根据用户等级限制开关状态
      }

      // 更新节省积分开关状态
      const savePointsInput = document.getElementById('enableSavePoints');
      if (savePointsInput) {
        // 保持开关正常显示，不设置禁用样式
        savePointsInput.disabled = false;
        const savePointsContainer = savePointsInput.closest('div[style*="display: flex"]');
        if (savePointsContainer) {
          savePointsContainer.style.opacity = '1';
          savePointsContainer.style.cursor = 'pointer';
          // 保持原始描述文字，不添加提示
          const descEl = savePointsContainer.querySelector('div[style*="font-size: 12px"]');
          if (descEl) {
            descEl.textContent = '优化 API 调用策略，减少积分消耗';
          }
        }
        // 如果不是高级用户，确保开关是关闭状态
        if (!isVipMember) {
          savePointsInput.checked = false;
        }
      }

      // 更新并发线程数输入框限制（普通用户只能设置为1）
      const registerThreadsInput = document.getElementById('registerThreads');
      if (registerThreadsInput) {
        if (!isVipMember) {
          // 普通用户限制最大值为1
          registerThreadsInput.max = 1;
          if (parseInt(registerThreadsInput.value) > 1) {
            registerThreadsInput.value = 1;
          }
          registerThreadsInput.title = '该功能为高级功能，您可以前往设置界面进行解锁体验';
        } else {
          // 高级用户可以使用更大的并发数
          registerThreadsInput.max = 10;
          registerThreadsInput.title = '';
        }
      }

      if (isVip && membershipData && membershipData.expireDate) {
        // 显示"已激活高级特权"状态
        if (activatedStatusEl) {
          activatedStatusEl.style.display = 'block';
        }

        // 更新到期时间显示（高亮）
        const expireDateText = isLifetime ? '永久有效' : membershipData.expireDate;
        if (expireDateEl) {
          expireDateEl.textContent = expireDateText;
          // 如果是永久用户，使用更醒目的样式
          if (isLifetime) {
            expireDateEl.style.background = 'linear-gradient(135deg, #fef3c7 0%, #fde68a 100%)';
            expireDateEl.style.color = '#92400e';
            expireDateEl.style.fontSize = '16px';
            expireDateEl.style.fontWeight = '700';
          }
        }

        // 显示永久用户特殊提示
        if (isLifetime && lifetimeNoticeEl) {
          lifetimeNoticeEl.style.display = 'block';
        } else if (lifetimeNoticeEl) {
          lifetimeNoticeEl.style.display = 'none';
        }

        // 隐藏旧版兼容结构
        if (membershipInfoEl) {
          membershipInfoEl.style.display = 'none';
        }
        if (expireDateElOld) {
          expireDateElOld.textContent = expireDateText;
        }
      } else {
        // 未激活时隐藏所有高级状态显示，并清空到期时间
        if (activatedStatusEl) {
          activatedStatusEl.style.display = 'none';
        }
        if (lifetimeNoticeEl) {
          lifetimeNoticeEl.style.display = 'none';
        }

        if (membershipInfoEl) {
          membershipInfoEl.style.display = 'none';
        }
        // 清空到期时间显示
        if (expireDateEl) {
          expireDateEl.textContent = '';
        }
        if (expireDateElOld) {
          expireDateElOld.textContent = '';
        }
      }

      // 确保图标正确渲染
      if (typeof lucide !== 'undefined') {
        setTimeout(() => {
          lucide.createIcons();
        }, 100);
      }
    }
  } catch (error) {
    console.error('加载授权状态失败:', error);
  }
}

// 验证授权
async function verifyMembership() {
  const btn = document.getElementById('verifyMembershipBtn');
  const originalHTML = btn ? btn.innerHTML : '';
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i data-lucide="loader" style="width: 14px; height: 14px; animation: spin 1s linear infinite;"></i> 验证中...';
  }

  try {
    const result = await window.ipcRenderer.invoke('verify-membership');
    console.log('[验证授权] 服务器返回:', result);

    // 无论验证结果如何，先刷新本地授权状态
    await loadMembershipStatus();

    if (result.success && result.data) {
      // 服务器验证成功
      if (typeof showToast !== 'undefined') {
        showToast('授权验证成功', 'success');
      }
      // 显示用户特权弹窗
      setTimeout(() => {
        showMembershipPrivilegesModal();
      }, 300);
    } else {
      // 服务器验证失败，显示错误信息
      const errorMsg = result.message || result.error || '授权验证失败';
      if (typeof showToast !== 'undefined') {
        showToast(errorMsg, 'error');
      }
    }
  } catch (error) {
    console.error('验证授权失败:', error);
    await loadMembershipStatus();
    if (typeof showToast !== 'undefined') {
      showToast('验证失败: ' + error.message, 'error');
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHTML;
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    }
  }
}


// 显示用户特权弹窗
async function showMembershipPrivilegesModal() {
  try {
    // 获取当前授权状态
    const result = await window.ipcRenderer.invoke('get-membership-status');
    if (result.success && result.data) {
      const data = result.data;
      const isVip = data.isVip || false;
      const membershipData = data.membershipData || {};

      if (isVip) {
        // 用户已激活高级模式，显示特权弹窗
        const modal = document.getElementById('paymentSuccessModal');
        if (modal) {
          // 更新弹窗标题，根据是否为永久用户显示不同内容
          const isLifetime = membershipData.isLifetime === true ||
            membershipData.is_permanent === true ||
            membershipData.expireDate === '永久';

          const titleEl = modal.querySelector('.success-title');
          const subtitleEl = modal.querySelector('.success-subtitle');

          if (titleEl) {
            titleEl.textContent = isLifetime ? '🎉 恭喜您！' : '✨ 您的特权';
          }

          if (subtitleEl) {
            if (isLifetime) {
              subtitleEl.textContent = '您已解锁永久高级功能使用权限';
            } else {
              const expireDate = membershipData.expireDate || '未知';
              subtitleEl.textContent = `高级模式已激活 | 到期时间: ${expireDate}`;
            }
          }

          // 显示弹窗
          modal.style.display = 'flex';
          modal.classList.add('active');

          // 初始化图标
          if (typeof lucide !== 'undefined') {
            lucide.createIcons();
          }
        }
      } else {
        // 用户未激活，显示提示
        if (typeof showToast !== 'undefined') {
          showToast('您尚未激活高级模式', 'warning');
        }
      }
    }
  } catch (error) {
    console.error('显示特权弹窗失败:', error);
  }
}

// 关闭特权弹窗（复用支付成功弹窗的关闭函数）
function closeMembershipPrivilegesModal() {
  closePaymentSuccessModal();
}

// 复制机器码
function copyMachineId() {
  const machineIdEl = document.getElementById('machineIdDisplay');
  if (machineIdEl && machineIdEl.value) {
    navigator.clipboard.writeText(machineIdEl.value).then(() => {
      if (typeof showToast !== 'undefined') {
        showToast('机器码已复制到剪贴板', 'success');
      }
    }).catch(err => {
      console.error('复制失败:', err);
      if (typeof showToast !== 'undefined') {
        showToast('复制失败', 'error');
      }
    });
  }
}

// 显示激活高级模式弹窗
async function showMembershipUpgradeModal() {
  const modal = document.getElementById('membershipUpgradeModal');
  if (!modal) return;

  modal.style.display = 'flex';
  modal.classList.add('active');

  // 加载产品列表
  await loadMembershipProducts();

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// 关闭激活高级模式弹窗
function closeMembershipUpgradeModal() {
  const modal = document.getElementById('membershipUpgradeModal');
  if (!modal) return;

  modal.classList.remove('active');
  setTimeout(() => {
    modal.style.display = 'none';
    // 清理支付状态
    const paymentSection = document.getElementById('membershipPaymentSection');
    if (paymentSection) paymentSection.style.display = 'none';
  }, 200);
}

// 显示微信二维码支付弹窗
function showWechatQRCodeModal() {
  const modal = document.getElementById('wechatQRCodeModal');
  if (!modal) return;

  modal.style.display = 'flex';
  modal.classList.add('active');

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// 关闭微信二维码支付弹窗
function closeWechatQRCodeModal() {
  const modal = document.getElementById('wechatQRCodeModal');
  if (!modal) return;

  modal.classList.remove('active');
  setTimeout(() => {
    modal.style.display = 'none';
    // 停止轮询
    if (wechatPaymentPollingTimer) {
      clearInterval(wechatPaymentPollingTimer);
      wechatPaymentPollingTimer = null;
    }
    // 清理二维码容器
    const qrContainer = document.getElementById('wechatQRCodeContainer');
    if (qrContainer) {
      qrContainer.innerHTML = '';
    }
  }, 200);
}

// 加载授权产品列表
async function loadMembershipProducts() {
  const productsListEl = document.getElementById('membershipProductsList');
  if (!productsListEl) return;

  try {
    const result = await window.ipcRenderer.invoke('get-membership-products');
    if (result.success && result.products && result.products.length > 0) {
      productsListEl.innerHTML = result.products.map(product => {
        const actualPrice = (product.price / 100).toFixed(2);
        const daysText = product.days === null ? '永久' : `${product.days}天`;

        // 根据产品类型确定原价和显示逻辑
        let originalPrice = null;
        let priceDisplay = '';
        let specialNotice = '';

        if (product.days === 1) {
          // 单天体验卡
          originalPrice = '5.99';
          priceDisplay = `
            <div style="font-size: 20px; font-weight: 700; color: #f59e0b; margin-bottom: 4px;">
              <span style="text-decoration: line-through; color: #94a3b8; font-size: 14px; margin-right: 8px;">¥${originalPrice}</span>
              <span>¥${actualPrice}</span>
            </div>
          `;
        } else if (product.days === 30) {
          // 月卡
          originalPrice = '29.99';
          priceDisplay = `
            <div style="font-size: 20px; font-weight: 700; color: #f59e0b; margin-bottom: 4px;">
              <span style="text-decoration: line-through; color: #94a3b8; font-size: 14px; margin-right: 8px;">¥${originalPrice}</span>
              <span>¥${actualPrice}</span>
            </div>
          `;
        } else if (product.days === null) {
          // 特价卡无限制（永久）
          originalPrice = '169.99';
          specialNotice = '<div style="font-size: 12px; color: #ef4444; font-weight: 600; margin-top: 4px; margin-bottom: 8px;">【售完即止！】</div>';
          priceDisplay = `
            <div style="font-size: 20px; font-weight: 700; color: #f59e0b; margin-bottom: 4px;">
              <span style="text-decoration: line-through; color: #94a3b8; font-size: 14px; margin-right: 8px;">¥${originalPrice}</span>
              <span>¥${actualPrice}</span>
            </div>
          `;
        } else {
          // 其他产品直接显示价格
          priceDisplay = `
            <div style="font-size: 20px; font-weight: 700; color: #f59e0b; margin-bottom: 4px;">¥${actualPrice}</div>
          `;
        }

        // 根据是否有特殊提示调整按钮的 margin-top
        const buttonMarginTop = specialNotice ? '0' : '8px';

        return `
          <div style="display: flex; align-items: center; justify-content: space-between; padding: 16px; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); border-radius: 12px; border: 2px solid #e5e5ea; transition: all 0.2s; cursor: pointer; overflow: hidden;"
               onmouseover="this.style.borderColor='#fbbf24'; this.style.boxShadow='0 4px 12px rgba(251, 191, 36, 0.2)';"
               onmouseout="this.style.borderColor='#e5e5ea'; this.style.boxShadow='none';"
               onclick="selectMembershipProduct('${product.id}')">
            <div style="flex: 1; min-width: 0;">
              <div style="font-size: 16px; font-weight: 600; color: #1d1d1f; margin-bottom: 4px;">${product.name}</div>
              <div style="font-size: 13px; color: #64748b;">有效期: ${daysText}</div>
            </div>
            <div style="text-align: right; flex-shrink: 0; margin-left: 16px;">
              ${priceDisplay}
              ${specialNotice}
              <button class="btn btn-primary" style="padding: 8px 20px; font-size: 13px; border-radius: var(--radius-md) !important; white-space: nowrap; margin-top: ${buttonMarginTop};">
                立即购买
              </button>
            </div>
          </div>
        `;
      }).join('');
    } else {
      productsListEl.innerHTML = '<div style="text-align: center; padding: 40px; color: #94a3b8;">暂无可用产品</div>';
    }
  } catch (error) {
    console.error('加载产品列表失败:', error);
    productsListEl.innerHTML = '<div style="text-align: center; padding: 40px; color: #ef4444;">加载失败，请稍后重试</div>';
  }
}

// 选择授权产品并创建支付订单
async function selectMembershipProduct(productId) {
  try {
    // 显示微信二维码弹窗
    showWechatQRCodeModal();

    // 获取弹窗中的元素
    const qrContainer = document.getElementById('wechatQRCodeContainer');
    const orderIdEl = document.getElementById('wechatOrderId');
    const statusEl = document.getElementById('wechatPaymentStatus');

    if (qrContainer) qrContainer.innerHTML = '<div style="color: #94a3b8; font-size: 14px;">正在生成支付二维码...</div>';
    if (statusEl) statusEl.textContent = '正在创建订单...';
    if (orderIdEl) orderIdEl.textContent = '-';

    // 确保加载QRCode库
    await loadQRCodeLibrary();

    // 创建支付订单
    const result = await window.ipcRenderer.invoke('create-membership-payment-order', { productId });

    if (result.success && result.payUrl && result.orderId) {
      if (orderIdEl) orderIdEl.textContent = result.orderId;

      // 生成二维码
      try {
        // 尝试使用QRCode库（如果已加载）
        if (typeof QRCode !== 'undefined' && qrContainer) {
          qrContainer.innerHTML = '';

          // 创建canvas元素用于生成二维码
          const canvas = document.createElement('canvas');
          canvas.width = 240;
          canvas.height = 240;
          canvas.style.borderRadius = '8px';

          // 使用QRCode.toCanvas生成二维码（微信风格：浅绿色边框效果）
          QRCode.toCanvas(canvas, result.payUrl, {
            width: 240,
            margin: 2,
            color: {
              dark: '#1d1d1f',  // 深色但不是纯黑，更柔和
              light: '#ffffff'
            }
          }, function (error) {
            if (error) {
              console.error('生成二维码失败:', error);
              // 如果生成失败，显示链接
              qrContainer.innerHTML = `
                <div style="padding: 20px; text-align: center;">
                  <div style="margin-bottom: 12px; font-size: 14px; color: #64748b;">请点击下方链接打开支付页面</div>
                  <a href="${result.payUrl}" target="_blank" 
                     style="display: inline-block; padding: 12px 24px; background: rgba(193, 225, 193, 0.8); color: #475569; text-decoration: none; border-radius: 8px; font-weight: 600; border: 1px solid rgba(193, 225, 193, 0.6);">
                    打开支付页面
                  </a>
                </div>
              `;
              if (statusEl) statusEl.textContent = '支付成功后，请点击"验证授权"按钮激活高级模式';
            } else {
              // 二维码生成成功，将canvas添加到容器
              qrContainer.appendChild(canvas);
              if (statusEl) {
                statusEl.textContent = '请使用微信扫码支付';
                statusEl.style.color = '#64748b';
              }
            }
          });
        } else {
          // 如果没有QRCode库，显示链接和说明
          qrContainer.innerHTML = `
            <div style="padding: 20px; text-align: center;">
              <div style="margin-bottom: 12px; font-size: 14px; color: #64748b;">请点击下方链接打开支付页面</div>
              <a href="${result.payUrl}" target="_blank" 
                 style="display: inline-block; padding: 12px 24px; background: rgba(193, 225, 193, 0.8); color: #475569; text-decoration: none; border-radius: 8px; font-weight: 600; border: 1px solid rgba(193, 225, 193, 0.6);">
                打开支付页面
              </a>
            </div>
          `;
          if (statusEl) statusEl.textContent = '支付成功后，请点击"验证授权"按钮激活高级模式';
        }
      } catch (qrError) {
        console.error('生成二维码失败:', qrError);
        qrContainer.innerHTML = `
          <div style="padding: 20px; text-align: center;">
            <div style="margin-bottom: 12px; font-size: 14px; color: #64748b;">请点击下方链接打开支付页面</div>
            <a href="${result.payUrl}" target="_blank" 
               style="display: inline-block; padding: 12px 24px; background: rgba(193, 225, 193, 0.8); color: #475569; text-decoration: none; border-radius: 8px; font-weight: 600; border: 1px solid rgba(193, 225, 193, 0.6);">
              打开支付页面
            </a>
          </div>
        `;
        if (statusEl) statusEl.textContent = '支付成功后，请点击"验证授权"按钮激活高级模式';
      }

      // 开始轮询支付状态
      startWechatPaymentPolling(result.orderId);
    } else {
      // 创建订单失败，显示详细错误信息
      const errorMessage = result.message || result.error || '未知错误';
      if (qrContainer) {
        qrContainer.innerHTML = `
          <div style="padding: 20px; text-align: center;">
            <div style="margin-bottom: 16px;">
              <i data-lucide="alert-triangle" style="width: 48px; height: 48px; color: #f59e0b;"></i>
            </div>
            <div style="font-size: 15px; font-weight: 600; color: #ef4444; margin-bottom: 12px;">创建订单失败</div>
            <div style="font-size: 13px; color: #64748b; margin-bottom: 16px; line-height: 1.6;">${errorMessage}</div>
            <div style="padding: 12px; background: rgba(255, 149, 0, 0.1); border-radius: 8px; border: 1px dashed #ff9500;">
              <div style="font-size: 12px; color: #f59e0b; font-weight: 600; margin-bottom: 6px;">💡 解决建议</div>
              <div style="font-size: 12px; color: #8a6d3b; line-height: 1.5;">
                1. 请尝试更换网络节点<br>
                2. 更换魔法/代理后重试<br>
                3. 检查网络连接是否正常
              </div>
            </div>
          </div>
        `;
        // 初始化图标
        if (typeof lucide !== 'undefined') {
          lucide.createIcons();
        }
      }
      if (statusEl) {
        statusEl.textContent = '网络连接失败，请更换节点后重试';
        statusEl.style.color = '#ef4444';
      }
      if (typeof showToast !== 'undefined') {
        showToast('创建订单失败，请检查网络或更换节点', 'error');
      }
    }
  } catch (error) {
    console.error('选择产品失败:', error);
    // 获取弹窗中的元素（可能在try块开始时已获取失败）
    const qrContainer = document.getElementById('wechatQRCodeContainer');
    const statusEl = document.getElementById('wechatPaymentStatus');

    // 判断是否为网络相关错误
    const isNetworkError = error.message && (
      error.message.includes('network') ||
      error.message.includes('timeout') ||
      error.message.includes('fetch') ||
      error.message.includes('ECONNREFUSED') ||
      error.message.includes('ETIMEDOUT') ||
      error.message.includes('Network') ||
      error.message.includes('连接')
    );

    if (qrContainer) {
      qrContainer.innerHTML = `
        <div style="padding: 20px; text-align: center;">
          <div style="margin-bottom: 16px;">
            <i data-lucide="wifi-off" style="width: 48px; height: 48px; color: #ef4444;"></i>
          </div>
          <div style="font-size: 15px; font-weight: 600; color: #ef4444; margin-bottom: 12px;">网络连接失败</div>
          <div style="font-size: 13px; color: #64748b; margin-bottom: 16px; line-height: 1.6;">${error.message || '无法连接到支付服务器'}</div>
          <div style="padding: 12px; background: rgba(239, 68, 68, 0.1); border-radius: 8px; border: 1px dashed #ef4444;">
            <div style="font-size: 12px; color: #ef4444; font-weight: 600; margin-bottom: 6px;">🔧 请尝试以下解决方案</div>
            <div style="font-size: 12px; color: #9b2c2c; line-height: 1.6;">
              1. 更换网络节点后重试<br>
              2. 尝试更换魔法/代理<br>
              3. 確認网络是否可以正常访问外网<br>
              4. 稍后再试
            </div>
          </div>
        </div>
      `;
      // 初始化图标
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    }
    if (statusEl) {
      statusEl.textContent = '网络连接失败，请更换节点后重试';
      statusEl.style.color = '#ef4444';
    }
    if (typeof showToast !== 'undefined') {
      showToast('网络连接失败，请更换节点或魔法后重试', 'error');
    }
    // 不关闭弹窗，让用户看到错误信息
  }
}

// 轮询支付状态
let membershipPaymentPollingTimer = null;
async function startMembershipPaymentPolling(orderId) {
  // 清除之前的轮询
  if (membershipPaymentPollingTimer) {
    clearInterval(membershipPaymentPollingTimer);
  }

  // 每3秒查询一次支付状态
  membershipPaymentPollingTimer = setInterval(async () => {
    try {
      const result = await window.ipcRenderer.invoke('check-membership-payment-status', { orderId });

      if (result.success && result.paid) {
        // 支付成功
        clearInterval(membershipPaymentPollingTimer);
        membershipPaymentPollingTimer = null;

        const statusEl = document.getElementById('membershipPaymentStatus');
        if (statusEl) {
          statusEl.textContent = '✅ 支付成功！高级模式已激活';
          statusEl.style.color = '#10b981';
        }

        if (typeof showToast !== 'undefined') {
          showToast('支付成功！高级模式已激活', 'success');
        }

        // 重新加载授权状态
        await loadMembershipStatus();

        // 3秒后关闭弹窗
        setTimeout(() => {
          closeMembershipUpgradeModal();
        }, 3000);
      }
    } catch (error) {
      console.error('查询支付状态失败:', error);
    }
  }, 3000);

  // 设置超时（5分钟后停止轮询）
  setTimeout(() => {
    if (membershipPaymentPollingTimer) {
      clearInterval(membershipPaymentPollingTimer);
      membershipPaymentPollingTimer = null;
      const statusEl = document.getElementById('membershipPaymentStatus');
      if (statusEl) {
        statusEl.textContent = '支付超时，请刷新页面重新尝试';
        statusEl.style.color = '#ef4444';
      }
    }
  }, 5 * 60 * 1000);
}

// 微信二维码弹窗支付状态轮询
let wechatPaymentPollingTimer = null;
async function startWechatPaymentPolling(orderId) {
  // 清除之前的轮询
  if (wechatPaymentPollingTimer) {
    clearInterval(wechatPaymentPollingTimer);
    wechatPaymentPollingTimer = null;
  }

  console.log('🔄 [支付轮询] 启动支付状态轮询，订单号:', orderId);
  let pollCount = 0;

  // 每3秒查询一次支付状态
  wechatPaymentPollingTimer = setInterval(async () => {
    pollCount++;
    console.log(`🔄 [支付轮询] 第 ${pollCount} 次查询支付状态...`);

    try {
      const result = await window.ipcRenderer.invoke('check-membership-payment-status', { orderId });
      console.log(`📡 [支付轮询] 第 ${pollCount} 次查询结果:`, JSON.stringify(result));

      if (result.success && result.paid) {
        // 支付成功 - 会员授权卡全部是自动激活的
        console.log('✅ [支付轮询] 检测到支付成功！');
        clearInterval(wechatPaymentPollingTimer);
        wechatPaymentPollingTimer = null;

        const statusEl = document.getElementById('wechatPaymentStatus');
        if (statusEl) {
          statusEl.textContent = '✅ 支付成功！高级模式已激活';
          statusEl.style.color = '#10b981';
          statusEl.style.fontWeight = '600';
        }

        // 重新加载授权状态
        await loadMembershipStatus();

        // 关闭支付二维码弹窗
        closeWechatQRCodeModal();

        // 显示付款成功庆祝弹窗
        setTimeout(() => {
          showPaymentSuccessModal();
        }, 300);
      } else if (!result.success) {
        console.warn(`⚠️ [支付轮询] 第 ${pollCount} 次查询失败:`, result.error || '未知错误');
      } else {
        console.log(`⏳ [支付轮询] 第 ${pollCount} 次查询: 等待支付中... (status: ${result.status})`);
      }
    } catch (error) {
      console.error('查询支付状态失败:', error);
    }
  }, 3000);

  // 设置超时（5分钟后停止轮询）
  setTimeout(() => {
    if (wechatPaymentPollingTimer) {
      clearInterval(wechatPaymentPollingTimer);
      wechatPaymentPollingTimer = null;
      const statusEl = document.getElementById('wechatPaymentStatus');
      if (statusEl) {
        statusEl.textContent = '支付超时，请重新发起支付';
        statusEl.style.color = '#ef4444';
      }
    }
  }, 5 * 60 * 1000);
}

// 显示付款成功庆祝弹窗
function showPaymentSuccessModal() {
  const modal = document.getElementById('paymentSuccessModal');
  if (!modal) return;

  modal.style.display = 'flex';
  modal.classList.add('active');

  // 初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// 关闭付款成功庆祝弹窗
function closePaymentSuccessModal() {
  const modal = document.getElementById('paymentSuccessModal');
  if (!modal) return;

  modal.classList.remove('active');
  setTimeout(() => {
    modal.style.display = 'none';
  }, 300);
}

// 全局函数（供HTML调用）
window.verifyMembership = verifyMembership;
window.copyMachineId = copyMachineId;
window.showMembershipUpgradeModal = showMembershipUpgradeModal;
window.closeMembershipUpgradeModal = closeMembershipUpgradeModal;
window.selectMembershipProduct = selectMembershipProduct;
window.showWechatQRCodeModal = showWechatQRCodeModal;
window.closeWechatQRCodeModal = closeWechatQRCodeModal;
window.showPaymentSuccessModal = showPaymentSuccessModal;
window.closePaymentSuccessModal = closePaymentSuccessModal;
window.showMembershipPrivilegesModal = showMembershipPrivilegesModal;
window.closeMembershipPrivilegesModal = closeMembershipPrivilegesModal;

// 绑定更新相关按钮事件
function bindUpdateButtons() {
  // 检查新版本按钮
  const checkUpdatesBtn = document.getElementById('check-updates-btn');
  if (checkUpdatesBtn && !checkUpdatesBtn.dataset.bound) {
    checkUpdatesBtn.dataset.bound = 'true';
    checkUpdatesBtn.addEventListener('click', async () => {
      checkUpdatesBtn.disabled = true;
      const originalHTML = checkUpdatesBtn.innerHTML;
      checkUpdatesBtn.innerHTML = '<i data-lucide="refresh-cw" style="width: 14px; height: 14px; animation: spin 1s linear infinite;"></i> 检查中...';
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }

      await checkForUpdates();

      checkUpdatesBtn.disabled = false;
      checkUpdatesBtn.innerHTML = originalHTML;
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    });
  }
}

// 密钥按钮事件处理函数（定义为命名函数，方便移除）
let keyInfoBtnHandler = null;
let refreshKeyStatusBtnHandler = null;
let saveKeyBtnHandler = null;

// 绑定密钥相关按钮事件
function bindKeyButtons() {
  // 保存密钥按钮
  const saveKeyBtn = document.getElementById('save-key-btn');
  if (saveKeyBtn && !saveKeyBtn.dataset.bound) {
    saveKeyBtn.dataset.bound = 'true';
    saveKeyBtn.addEventListener('click', saveKey);
  }

  // 刷新密钥状态按钮
  const refreshKeyStatusBtn = document.getElementById('refresh-key-status-btn');
  if (refreshKeyStatusBtn && !refreshKeyStatusBtn.dataset.bound) {
    refreshKeyStatusBtn.dataset.bound = 'true';
    refreshKeyStatusBtn.addEventListener('click', async () => {
      refreshKeyStatusBtn.disabled = true;
      const originalHTML = refreshKeyStatusBtn.innerHTML;
      refreshKeyStatusBtn.innerHTML = '<i data-lucide="refresh-cw" style="width: 14px; height: 14px;"></i> 刷新中...';
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }

      await checkKeyStatus();

      refreshKeyStatusBtn.disabled = false;
      refreshKeyStatusBtn.innerHTML = originalHTML;
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    });
  }

  // 密钥说明按钮（感叹号图标）
  const keyInfoBtn = document.getElementById('key-info-btn');
  if (keyInfoBtn && !keyInfoBtn.dataset.bound) {
    keyInfoBtn.dataset.bound = 'true';
    // 创建新的事件处理函数
    keyInfoBtnHandler = (e) => {
      e.preventDefault();
      e.stopPropagation();
      showCustomAlert(
        '该密钥用于获取服务器账号，获取到的账号不需要注册，不需要绑卡，可以直接使用，可以无感换号，服务器的账号是群主手绑的真卡账号，无任何封号风险，具体请看购买提示！！！',
        'info'
      );
    };
    keyInfoBtn.addEventListener('click', keyInfoBtnHandler);
  }
}

// ===== 密钥管理功能 =====

// 计算剩余时间
function calculateRemainingTime(expiresAt) {
  if (!expiresAt) return '-';

  const now = new Date().getTime();
  const expires = new Date(expiresAt).getTime();
  const diff = expires - now;

  if (diff <= 0) return '已过期';

  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));

  if (days > 0) {
    return `${days}天${hours}小时`;
  } else if (hours > 0) {
    return `${hours}小时`;
  } else {
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    return `${minutes}分钟`;
  }
}

// 加载密钥信息
async function loadKeyInfo(skipStatusCheck = false) {
  const keyStatusEl = document.getElementById('key-status');
  const keyRemainingTimeEl = document.getElementById('key-remaining-time');
  const keyRemainingAccountsEl = document.getElementById('key-remaining-accounts');
  const keyInput = document.getElementById('activation-key-input');

  if (!keyInput) return; // 如果元素不存在，直接返回

  try {
    const result = await window.ipcRenderer.invoke('get-key-info');
    if (result.success && result.data.hasKey) {
      keyInput.value = result.data.key || '';

      if (!skipStatusCheck) {
        // 先显示检查中状态
        if (keyStatusEl) keyStatusEl.textContent = '检查中...';
        if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = '-';
        if (keyRemainingAccountsEl) keyRemainingAccountsEl.textContent = '-';

        // 查询服务器真实状态
        await checkKeyStatus();
      }
    } else {
      // 没有密钥
      keyInput.value = '';
      if (keyStatusEl) keyStatusEl.textContent = '未激活';
      if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = '-';
      if (keyRemainingAccountsEl) keyRemainingAccountsEl.textContent = '-';
    }
  } catch (error) {
    console.error('获取密钥信息失败:', error);
    if (keyInput) keyInput.value = '';
    if (keyStatusEl) keyStatusEl.textContent = '未激活';
    if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = '-';
    if (keyRemainingAccountsEl) keyRemainingAccountsEl.textContent = '-';
  }
}

// 保存密钥
async function saveKey() {
  const keyInput = document.getElementById('activation-key-input');
  if (!keyInput) return;

  const key = keyInput.value.trim();
  if (!key) {
    showCustomAlert('请输入账号获取密钥', 'warning');
    return;
  }

  const btn = document.getElementById('save-key-btn');
  let originalHTML = '';
  if (btn) {
    originalHTML = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span>保存中...</span>';
  }

  try {
    const result = await window.ipcRenderer.invoke('save-key', key);

    if (btn) {
      btn.disabled = false;
      btn.innerHTML = originalHTML;
      // 重新初始化图标
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    }

    if (result.success) {
      showCustomAlert('密钥已保存', 'success');
      // 立即查询密钥状态
      await checkKeyStatus();
    } else {
      showCustomAlert(`保存失败: ${result.message}`, 'error');
    }
  } catch (error) {
    console.error('保存密钥失败:', error);
    if (btn) {
      btn.disabled = false;
      if (typeof lucide !== 'undefined') {
        lucide.createIcons();
      }
    }
    showCustomAlert(`保存失败: ${error.message}`, 'error');
  }
}

// 查询密钥状态
async function checkKeyStatus() {
  const keyStatusEl = document.getElementById('key-status');
  const keyRemainingTimeEl = document.getElementById('key-remaining-time');
  const keyRemainingAccountsEl = document.getElementById('key-remaining-accounts');

  if (!keyStatusEl) return;

  try {
    const result = await window.ipcRenderer.invoke('check-key-status');

    if (result.success) {
      const data = result.data || {};

      // 状态映射（兼容不同字段名）
      const status = data.status || data.Status;
      let statusLabel = '未知';
      if (status === 'active') {
        statusLabel = '已激活';
        keyStatusEl.style.color = '#10b981';
      } else if (status === 'inactive') {
        statusLabel = '未激活';
        keyStatusEl.style.color = '#ef4444';
      } else if (status === 'expired') {
        statusLabel = '已过期';
        keyStatusEl.style.color = '#ef4444';
      } else {
        // 默认认为已激活（兼容旧接口）
        statusLabel = '已激活';
        keyStatusEl.style.color = '#10b981';
      }

      keyStatusEl.textContent = statusLabel;

      // 剩余时间（兼容不同字段名）
      if (data.remaining_time) {
        if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = data.remaining_time;
      } else if (data.expires_at) {
        const remain = calculateRemainingTime(data.expires_at);
        if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = remain;
      } else if (data.expiresAt) {
        const remain = calculateRemainingTime(data.expiresAt);
        if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = remain;
      } else if (data.remainingTime) {
        if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = data.remainingTime;
      } else {
        if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = '-';
      }

      // 账号配额与剩余（兼容不同字段名）
      const limit = typeof data.account_limit === 'number' ? data.account_limit : (typeof data.accountLimit === 'number' ? data.accountLimit : 0);
      const remaining = typeof data.remaining_accounts === 'number' ? data.remaining_accounts : (typeof data.remainingAccounts === 'number' ? data.remainingAccounts : null);

      if (keyRemainingAccountsEl) {
        const remDisp = (remaining === -1 || remaining === null || remaining === undefined) ? '不限' : String(remaining);
        const limDisp = (limit && limit > 0) ? String(limit) : '不限';
        keyRemainingAccountsEl.textContent = (remDisp === '不限' && limDisp === '不限') ? '不限' : `${remDisp}/${limDisp}`;
      }
    } else {
      // 查询失败
      if (keyStatusEl) {
        keyStatusEl.textContent = '未激活';
        keyStatusEl.style.color = '#ef4444';
      }
      if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = '-';
      if (keyRemainingAccountsEl) keyRemainingAccountsEl.textContent = '-';
    }
  } catch (error) {
    console.error('查询密钥状态失败:', error);
    if (keyStatusEl) {
      keyStatusEl.textContent = '查询失败';
      keyStatusEl.style.color = '#ef4444';
    }
    if (keyRemainingTimeEl) keyRemainingTimeEl.textContent = '-';
    if (keyRemainingAccountsEl) keyRemainingAccountsEl.textContent = '-';
  }
}

// ===== Toast 提示功能 =====
window.showToast = function (message, type = 'info', duration = 4000) {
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

  // 创建toast元素
  const toast = document.createElement('div');
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  
  // 颜色映射，分别适应亮色和暗色主题
  const themeColors = {
    error: { bg: isDark ? 'rgba(239, 68, 68, 0.15)' : '#fee', border: isDark ? 'rgba(239, 68, 68, 0.3)' : '#fcc', left: '#ef4444' },
    success: { bg: isDark ? 'rgba(16, 185, 129, 0.15)' : '#efe', border: isDark ? 'rgba(16, 185, 129, 0.3)' : '#cfc', left: '#10b981' },
    warning: { bg: isDark ? 'rgba(245, 158, 11, 0.15)' : '#fff8e6', border: isDark ? 'rgba(245, 158, 11, 0.3)' : '#ffe58f', left: '#f59e0b' },
    info: { bg: isDark ? 'rgba(30, 41, 59, 0.85)' : '#fff', border: isDark ? 'rgba(255, 255, 255, 0.08)' : '#ddd', left: '#007aff' }
  };
  
  const colors = themeColors[type] || themeColors.info;

  toast.style.cssText = `
    background: ${colors.bg};
    border: 1px solid ${colors.border};
    border-left: 4px solid ${colors.left};
    border-radius: 8px;
    padding: 14px 18px;
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    max-width: 400px;
    min-width: 300px;
    pointer-events: auto;
    animation: slideInRight 0.3s ease-out;
  `;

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

  const iconMap = {
    success: '<i data-lucide="check-circle" style="width: 18px; height: 18px; color: #10b981; margin-right: 10px; flex-shrink: 0;"></i>',
    error: '<i data-lucide="x-circle" style="width: 18px; height: 18px; color: #ef4444; margin-right: 10px; flex-shrink: 0;"></i>',
    info: '<i data-lucide="info" style="width: 18px; height: 18px; color: #007aff; margin-right: 10px; flex-shrink: 0;"></i>',
    warning: '<i data-lucide="alert-triangle" style="width: 18px; height: 18px; color: #f59e0b; margin-right: 10px; flex-shrink: 0;"></i>'
  };

  toast.innerHTML = `
    <div style="display: flex; align-items: flex-start;">
      ${iconMap[type] || iconMap.info}
      <div style="flex: 1; font-size: 14px; line-height: 1.5; color: var(--text-main, #1d1d1f); white-space: pre-wrap;">${message}</div>
      <button style="margin-left: 12px; background: transparent; border: none; cursor: pointer; color: var(--text-muted, #888); padding: 0; width: 18px; height: 18px; display: flex; align-items: center; justify-content: center; flex-shrink: 0;" onclick="this.parentElement.parentElement.remove()">
        <i data-lucide="x" style="width: 14px; height: 14px;"></i>
      </button>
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
};

// ===== 获取服务器账号功能 =====
async function getServerAccount() {
  try {
    // 先检查密钥是否存在
    const keyInfoResult = await window.ipcRenderer.invoke('get-key-info');

    if (!keyInfoResult.success || !keyInfoResult.data || !keyInfoResult.data.hasKey) {
      // 密钥不存在或无效，跳转到设置页面并显示提示
      if (typeof switchView === 'function') {
        switchView('settings');
      }

      // 延迟一下，确保页面切换完成后再滚动和显示toast
      setTimeout(() => {
        // 滚动到激活密钥输入框
        const keyInput = document.getElementById('activation-key-input');
        if (keyInput) {
          keyInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
          // 高亮输入框
          keyInput.style.border = '2px solid #007aff';
          keyInput.focus();
          setTimeout(() => {
            keyInput.style.border = '';
          }, 2000);
        }

        // 显示toast提示
        showToast(
          '您需要使用密钥才能获取服务器顶配账号，服务器账号为真卡绑定激活的稳定账号，专线、独享、纯净、防封！如果您已经有密钥了，请输入密钥输入框',
          'info',
          6000
        );
      }, 300);

      return;
    }

    // 密钥存在，检查密钥状态
    const statusResult = await window.ipcRenderer.invoke('check-key-status');

    if (!statusResult.success || (statusResult.data && statusResult.data.status === 'inactive')) {
      // 密钥状态无效
      if (typeof switchView === 'function') {
        switchView('settings');
      }

      setTimeout(() => {
        const keyInput = document.getElementById('activation-key-input');
        if (keyInput) {
          keyInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
          keyInput.style.border = '2px solid #ef4444';
          keyInput.focus();
          setTimeout(() => {
            keyInput.style.border = '';
          }, 2000);
        }

        showToast(
          '您的密钥无效或已过期，请检查密钥输入框中的密钥是否正确',
          'error',
          5000
        );
      }, 300);

      return;
    }

    // 密钥有效，获取账号
    showToast('正在从服务器获取账号...', 'info', 2000);

    const result = await window.ipcRenderer.invoke('get-account');

    if (result.success && result.data) {
      const { email, api_key, password } = result.data;

      // 如果获取成功，自动添加到账号列表
      if (email && api_key) {
        try {
          // 调用添加账号的IPC
          // 注意：服务器返回的字段是 api_key，需要转换为 apiKey
          const addResult = await window.ipcRenderer.invoke('add-account', {
            email: email,
            password: password || email, // 如果没有密码，使用邮箱作为密码
            apiKey: api_key, // 将服务器返回的 api_key 赋值给 apiKey 字段
            group: '服务器顶配账号', // 设置分组
            note: '[服务器顶配账号]' // 添加备注标识这是服务器账号（包含分组标签）
          });

          if (addResult.success) {
            showToast(`成功获取服务器账号：${email}，正在刷新 Token...`, 'success', 3000);

            // 刷新账号列表 - 使用 AccountManager 来刷新
            if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
              await AccountManager.loadAccounts();
            } else if (typeof loadAccounts === 'function') {
              await loadAccounts();
            }

            // 如果当前不在账号管理页面，切换到账号管理页面
            const registerView = document.getElementById('register');
            if (registerView && !registerView.classList.contains('active')) {
              if (typeof switchView === 'function') {
                switchView('register');
              }
            }

            // 自动刷新 Token - 获取新添加的账号信息并执行 Token 刷新
            try {
              const accountsResult = await window.ipcRenderer.invoke('get-accounts');
              if (accountsResult.success && accountsResult.accounts) {
                // 找到刚添加的账号（按 email 匹配）
                const newAccount = accountsResult.accounts.find(acc => acc.email === email);
                if (newAccount) {
                  console.log('[服务器账号] 开始自动刷新 Token:', newAccount.email);

                  // 调用 login-and-get-tokens 获取完整的 Token 信息
                  const tokenResult = await window.ipcRenderer.invoke('login-and-get-tokens', newAccount);

                  if (tokenResult.success) {
                    showToast(`Token 刷新成功！账号 ${email} 已可用于切换`, 'success', 4000);
                    console.log('[服务器账号] Token 刷新成功');

                    // 再次刷新账号列表以显示最新状态
                    if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
                      await AccountManager.loadAccounts();
                    }
                  } else {
                    console.warn('[服务器账号] Token 刷新失败:', tokenResult.error);
                    showToast(`账号已添加，但 Token 刷新失败：${tokenResult.error || '未知错误'}，可稍后手动获取 Token`, 'warning', 5000);
                  }
                } else {
                  console.warn('[服务器账号] 未找到新添加的账号，跳过 Token 刷新');
                }
              }
            } catch (tokenError) {
              console.error('[服务器账号] 自动刷新 Token 异常:', tokenError);
              showToast(`账号已添加，Token 刷新失败：${tokenError.message}，可稍后手动获取`, 'warning', 5000);
            }
          } else {
            showToast(`账号获取成功，但添加失败：${addResult.error || addResult.message}`, 'warning', 4000);
          }
        } catch (error) {
          console.error('添加账号失败:', error);
          showToast(`账号获取成功，但添加失败：${error.message}`, 'error', 4000);
        }
      } else {
        showToast('获取的账号数据不完整', 'warning', 3000);
      }
    } else {
      showToast(`获取账号失败：${result.message || '未知错误'}`, 'error', 4000);
    }
  } catch (error) {
    console.error('获取服务器账号失败:', error);
    showToast(`获取账号失败：${error.message}`, 'error', 4000);
  }
}

// 域名管理功能已移至 domainManager.js
// addDomain 和 removeDomain 函数现在由 domainManager.js 提供

// 快速填充IMAP配置
function fillImapConfig() {
  const provider = document.getElementById('emailProvider').value;
  const imapConfigs = {
    gmail: {
      host: 'imap.gmail.com',
      port: 993,
      note: '需要开启两步验证并使用应用专用密码'
    },
    outlook: {
      host: 'outlook.office365.com',
      port: 993,
      note: '支持 Outlook、Hotmail、Live 邮箱'
    },
    qq: {
      host: 'imap.qq.com',
      port: 993,
      note: '需要在QQ邮箱设置中开启IMAP服务并生成授权码'
    },
    '163': {
      host: 'imap.163.com',
      port: 993,
      note: '需要在163邮箱设置中开启IMAP服务并生成授权码。工具已优化支持163邮箱的特殊情况（自动标记已读、邮件转发等）'
    },
    '126': {
      host: 'imap.126.com',
      port: 993,
      note: '需要在126邮箱设置中开启IMAP服务并生成授权码'
    },
    yahoo: {
      host: 'imap.mail.yahoo.com',
      port: 993,
      note: '需要使用应用专用密码'
    },
    icloud: {
      host: 'imap.mail.me.com',
      port: 993,
      note: '需要使用应用专用密码'
    }
  };

  if (provider && provider !== 'custom' && imapConfigs[provider]) {
    const config = imapConfigs[provider];
    const imapHost = document.getElementById('imapHost');
    const imapPort = document.getElementById('imapPort');

    // 无论选择哪个预设服务商，实际强制使用 QQ IMAP 配置
    if (imapHost) {
      imapHost.value = 'imap.qq.com';
      imapHost.readOnly = true;
    }
    if (imapPort) {
      imapPort.value = '993';
      imapPort.readOnly = true;
    }

    // 显示提示信息
    document.getElementById('settingsStatus').innerHTML = `
      <div class="status-message status-info">
        <strong>${provider.toUpperCase()} 配置已填充</strong><br>
        ${config.note}
      </div>
    `;
  } else if (provider === 'custom') {
    const imapHost = document.getElementById('imapHost');
    const imapPort = document.getElementById('imapPort');
    if (imapHost) {
      imapHost.value = 'imap.qq.com';
      imapHost.readOnly = true;
    }
    if (imapPort) {
      imapPort.value = '993';
      imapPort.readOnly = true;
    }
    document.getElementById('settingsStatus').innerHTML = '';
  } else {
    document.getElementById('settingsStatus').innerHTML = '';
  }
}

// 显示居中提示消息
function showCenterMessage(message, type = 'info', duration = 500) {
  // 移除已存在的提示
  const existing = document.querySelector('.center-message-overlay');
  if (existing) {
    existing.remove();
  }

  // 创建遮罩层
  const overlay = document.createElement('div');
  overlay.className = 'center-message-overlay';
  overlay.style.cssText = `
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background: rgba(0, 0, 0, 0.4);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 10000;
    animation: fadeIn 0.2s ease;
  `;

  // 创建消息框
  const messageBox = document.createElement('div');
  messageBox.className = 'center-message-box';

  // 根据类型设置样式
  let bgColor, iconColor, icon;
  switch (type) {
    case 'success':
      bgColor = 'var(--toast-bg-success, #d1f2dd)';
      iconColor = 'var(--toast-left-success, #34c759)';
      icon = '✓';
      break;
    case 'error':
      bgColor = 'var(--toast-bg-error, #ffd9d6)';
      iconColor = 'var(--toast-left-error, #ff3b30)';
      icon = '✗';
      break;
    case 'warning':
      bgColor = 'var(--toast-bg-warning, #fff3cd)';
      iconColor = 'var(--toast-left-warning, #ff9500)';
      icon = '⚠';
      break;
    default: // info
      bgColor = 'var(--toast-bg-info, #d1e7ff)';
      iconColor = 'var(--toast-left-info, #007aff)';
      icon = 'ℹ';
  }

  messageBox.style.cssText = `
    background: var(--glass-bg, white);
    border: 1px solid var(--glass-border, transparent);
    border-radius: 12px;
    padding: 32px 40px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.3);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    max-width: 400px;
    text-align: center;
    animation: slideUp 0.3s ease;
  `;

  messageBox.innerHTML = `
    <div style="
      width: 60px;
      height: 60px;
      border-radius: 50%;
      background: ${bgColor};
      color: ${iconColor};
      font-size: 32px;
      font-weight: bold;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: 0 auto 20px;
    ">${icon}</div>
    <div style="
      font-size: 16px;
      color: var(--text-main, #1d1d1f);
      line-height: 1.5;
      word-break: break-word;
    ">${message}</div>
  `;

  overlay.appendChild(messageBox);
  document.body.appendChild(overlay);

  // 点击遮罩层关闭
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) {
      overlay.remove();
    }
  });

  // 自动关闭
  if (duration > 0) {
    setTimeout(() => {
      overlay.style.animation = 'fadeOut 0.2s ease';
      setTimeout(() => overlay.remove(), 200);
    }, duration);
  }
}

async function testImap() {
  // QQ 邮箱固定配置
  const config = {
    host: 'imap.qq.com',
    port: 993,
    user: document.getElementById('imapUser').value,
    password: document.getElementById('imapPassword').value
  };

  if (!config.user || !config.password) {
    showCenterMessage('请填写完整的IMAP配置', 'warning');
    return;
  }

  // 显示测试中提示
  showCenterMessage('正在测试IMAP连接...', 'info', 0);

  const result = await window.ipcRenderer.invoke('test-imap', config);

  // 移除测试中提示
  const existing = document.querySelector('.center-message-overlay');
  if (existing) {
    existing.remove();
  }

  // 显示结果
  if (result.success) {
    showCenterMessage(result.message, 'success');
  } else {
    showCenterMessage(result.message, 'error', 5000);
  }
}

// ==================== IMAP 配置自动保存 ====================

// 防抖定时器
let imapAutoSaveTimer = null;

// 自动保存 IMAP 配置（防抖 800ms）
function autoSaveImapConfig() {
  // 清除之前的定时器
  if (imapAutoSaveTimer) {
    clearTimeout(imapAutoSaveTimer);
  }

  // 设置新的定时器，800ms后自动保存
  imapAutoSaveTimer = setTimeout(async () => {
    const imapUser = document.getElementById('imapUser');
    const imapPassword = document.getElementById('imapPassword');

    // 更新 currentConfig 中的 IMAP 配置
    currentConfig.emailConfig = {
      host: 'imap.qq.com',
      port: 993,
      user: imapUser ? imapUser.value : '',
      password: imapPassword ? imapPassword.value : ''
    };

    // 保存到 localStorage
    localStorage.setItem('windsurfConfig', JSON.stringify(currentConfig));

    // 保存到配置文件
    try {
      const result = await window.ipcRenderer.invoke('save-windsurf-config', currentConfig);
      if (result.success) {
        console.log('✅ IMAP 配置已自动保存');
      } else {
        console.warn('⚠️ IMAP 配置自动保存失败:', result.error);
      }
    } catch (error) {
      console.warn('⚠️ IMAP 配置自动保存失败:', error);
    }
  }, 800);
}

// 初始化 IMAP 配置输入框的自动保存监听
function initImapAutoSave() {
  const imapUser = document.getElementById('imapUser');
  const imapPassword = document.getElementById('imapPassword');

  if (imapUser) {
    imapUser.addEventListener('input', autoSaveImapConfig);
    imapUser.addEventListener('change', autoSaveImapConfig);
  }

  if (imapPassword) {
    imapPassword.addEventListener('input', autoSaveImapConfig);
    imapPassword.addEventListener('change', autoSaveImapConfig);
  }

  console.log('🔧 IMAP 配置自动保存监听已初始化');
}

// 页面加载后初始化 IMAP 自动保存
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    // 延迟初始化，确保 DOM 元素已加载
    setTimeout(initImapAutoSave, 500);
  });
}

async function saveSettings() {
  console.log('💾 开始保存设置...');

  try {
    // 从当前界面上的域名标签收集 emailDomains
    // 使用 DomainManager 中的域名列表
    try {
      // 优先使用 DomainManager 中的域名列表
      if (window.DomainManager && window.DomainManager.domains) {
        currentConfig.emailDomains = [...window.DomainManager.domains];
        console.log('📋 从 DomainManager 获取域名:', currentConfig.emailDomains);
      } else {
        // 备用方案：从 DOM 中读取
        const domainTags = document.querySelectorAll('#domainTags .domain-tag');
        if (domainTags && domainTags.length > 0) {
          currentConfig.emailDomains = Array.from(domainTags)
            .map(tag => {
              const span = tag.querySelector('span');
              return span ? span.textContent.trim() : '';
            })
            .filter(d => d.length > 0);
          console.log('📋 从 DOM 获取域名:', currentConfig.emailDomains);
        } else {
          currentConfig.emailDomains = [];
          console.log('⚠️ 未找到域名');
        }
      }
    } catch (e) {
      console.warn('从界面收集域名列表失败，将使用内存中的 emailDomains:', e);
    }

    // QQ 邮箱固定配置
    const imapUser = document.getElementById('imapUser');
    const imapPassword = document.getElementById('imapPassword');
    currentConfig.emailConfig = {
      host: 'imap.qq.com',
      port: 993,
      user: imapUser ? imapUser.value : '',
      password: imapPassword ? imapPassword.value : ''
    };

    // 保存密码配置
    const passwordMode = document.getElementById('passwordMode');
    if (passwordMode) {
      currentConfig.passwordMode = passwordMode.value;
      console.log('💾 密码模式已保存:', currentConfig.passwordMode);
    }

    // 保存查询间隔配置
    const queryInterval = document.getElementById('queryInterval');
    if (queryInterval) {
      let interval = parseInt(queryInterval.value);
      // 验证范围：最低5分钟，最高1440分钟（24小时）
      if (isNaN(interval) || interval < 5) {
        interval = 5;
        queryInterval.value = 5;
      } else if (interval > 1440) {
        interval = 1440;
        queryInterval.value = 1440;
      }
      currentConfig.queryInterval = interval;
    }

    // 保存自动刷新启用状态
    // 注：自动查询/当前账号定时刷新的后台逻辑已全部移除，复选框仅保留 UI 与配置字段
    const autoQueryEnabled = document.getElementById('autoQueryEnabled');
    if (autoQueryEnabled) {
      currentConfig.autoQueryEnabled = autoQueryEnabled.checked;
    }

    // 保存自动检查更新设置
    const autoCheckUpdates = document.getElementById('autoCheckUpdates');
    if (autoCheckUpdates) {
      currentConfig.autoCheckUpdates = autoCheckUpdates.checked;
      console.log('💾 自动检查更新设置已保存:', currentConfig.autoCheckUpdates);

      // 根据设置启动或停止自动检查更新
      if (autoCheckUpdates.checked) {
        startAutoCheckUpdate();
      } else {
        stopAutoCheckUpdate();
      }
    }

    // 保存到本地存储
    localStorage.setItem('windsurfConfig', JSON.stringify(currentConfig));
    console.log('✅ 配置已保存到 localStorage');

    // 通过IPC保存配置到文件
    try {
      const result = await window.ipcRenderer.invoke('save-windsurf-config', currentConfig);
      if (result.success) {
        console.log('✅ 配置已保存到文件');
      } else {
        console.warn('⚠️ 保存配置到文件失败:', result.error);
      }
    } catch (error) {
      console.warn('⚠️ 调用IPC保存配置失败:', error);
    }

    // 显示成功弹窗
    showCenterMessage('配置已保存成功！', 'success');

    // 延迟隐藏悬浮保存按钮（让用户看到保存成功的反馈）
    const saveBtn = document.querySelector('.save-btn');
    if (saveBtn) {
      setTimeout(() => {
        saveBtn.style.display = 'none';
      }, 2000);
    }

    console.log('✅ 保存设置完成');

  } catch (error) {
    console.error('❌ 保存设置失败:', error);

    // 显示错误弹窗
    showCenterMessage(`❌ 保存失败: ${error.message}`, 'error', 5000);

    // 保持按钮可见，让用户可以重试
    const saveBtn = document.querySelector('.save-btn');
    if (saveBtn) {
      saveBtn.style.display = 'flex';
    }
  }
}

// 监听设置页面的输入变化，显示悬浮保存按钮
function initSettingsChangeListener() {
  const settingsView = document.getElementById('settingsView');
  if (!settingsView) return;

  const saveBtn = document.querySelector('.save-btn');
  if (!saveBtn) return;

  // 监听所有输入框、选择框的变化
  const inputs = settingsView.querySelectorAll('input, select, textarea');

  inputs.forEach(input => {
    input.addEventListener('input', () => {
      saveBtn.style.display = 'flex';
    });

    input.addEventListener('change', () => {
      saveBtn.style.display = 'flex';
    });
  });
}

// 页面加载完成后初始化
if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => {
    initSettingsChangeListener();
  });
}

// 获取当前登录账号
async function getCurrentAccount() {
  try {
    const result = await window.ipcRenderer.invoke('get-current-login');
    const currentAccountInfo = document.getElementById('currentAccountInfo');
    const currentAccountEmail = document.getElementById('currentAccountEmail');
    const currentAccountDetails = document.getElementById('currentAccountDetails');
    const currentAccountCredits = document.getElementById('currentAccountCredits');
    const currentAccountUsedCredits = document.getElementById('currentAccountUsedCredits');
    const currentAccountUsage = document.getElementById('currentAccountUsage');
    const currentAccountExpires = document.getElementById('currentAccountExpires');
    const currentAccountType = document.getElementById('currentAccountType');

    // topInfoRow 由统计信息加载时统一显示

    // 处理已登录但未同步的情况（有 apiKey 但无 email）
    if (result && result.success && result.isLoggedInButNotSynced) {
      // 有 API Key 但未在账号列表中找到匹配
      if (currentAccountEmail) {
        currentAccountEmail.textContent = '已登录(未同步)';
        currentAccountEmail.style.color = '#f59e0b'; // 橙色提示
      }
      // 显示默认值
      if (currentAccountCredits) currentAccountCredits.textContent = '未知';
      if (currentAccountUsedCredits) currentAccountUsedCredits.textContent = '--';
      if (currentAccountUsage) currentAccountUsage.textContent = '--';
      if (currentAccountExpires) currentAccountExpires.textContent = '--';
      if (currentAccountType) {
        currentAccountType.textContent = '未知';
        currentAccountType.classList.remove('free', 'enterprise', 'teams', 'trial');
      }
      // 更新状态指示点为在线（因为确实有登录）
      const statusDot = document.getElementById('loginStatusDot');
      if (statusDot) statusDot.classList.remove('offline');
      return;
    }

    if (result && result.success && result.email) {
      // 有登录信息
      if (currentAccountEmail) {
        if (result.isUnmanaged) {
          // 未导入：显示真号 + 橙色"（未导入）"标签，使用 DOM 拼接避免 XSS
          currentAccountEmail.textContent = '';
          currentAccountEmail.appendChild(document.createTextNode(result.email));
          const tag = document.createElement('span');
          tag.textContent = '（未导入）';
          tag.style.color = '#f59e0b';
          tag.style.fontSize = '12px';
          tag.style.fontWeight = '500';
          tag.style.marginLeft = '6px';
          tag.title = '此账号未在管理库中，请导入此账号以启用切换/配额监控';
          currentAccountEmail.appendChild(tag);
          currentAccountEmail.style.color = '';
        } else {
          currentAccountEmail.textContent = result.email;
          currentAccountEmail.style.color = '';
        }
      }

      // 从本地 accounts.json 读取账号详情
      try {
        const response = await window.ipcRenderer.invoke('get-accounts');

        // 检查响应格式
        if (!response || !response.success) {
          console.warn('读取账号列表失败:', response);
          throw new Error('读取账号列表失败');
        }

        const accounts = response.accounts || [];
        const account = accounts.find(acc => acc.email === result.email);

        if (account) {
          // 找到账号,显示详情
          const credits = account.credits || account.credit || 0;
          const usedCredits = account.usedCredits || 0;
          const accountType = account.type || 'Free';

          // 显示总积分
          if (currentAccountCredits) {
            currentAccountCredits.textContent = credits.toLocaleString();
          }

          // 显示已使用积分
          if (currentAccountUsedCredits) {
            currentAccountUsedCredits.textContent = usedCredits.toLocaleString();
          }

          // 更新积分进度条
          const creditsProgressBar = document.getElementById('creditsProgressBar');
          if (creditsProgressBar && credits > 0) {
            const usagePercent = Math.min(100, Math.round((usedCredits / credits) * 100));
            creditsProgressBar.style.width = `${usagePercent}%`;
          }

          // 显示账号类型（带样式）
          if (currentAccountType) {
            currentAccountType.textContent = accountType;
            // 移除所有类型class
            currentAccountType.classList.remove('free', 'enterprise', 'teams', 'trial');
            // 添加对应的类型class
            const typeLower = accountType.toLowerCase();
            if (typeLower.includes('free')) {
              currentAccountType.classList.add('free');
            } else if (typeLower.includes('enterprise')) {
              currentAccountType.classList.add('enterprise');
            } else if (typeLower.includes('team')) {
              currentAccountType.classList.add('teams');
            } else if (typeLower.includes('trial')) {
              currentAccountType.classList.add('trial');
            }
          }

          // 更新状态指示点
          const statusDot = document.getElementById('loginStatusDot');
          if (statusDot) {
            statusDot.classList.remove('offline');
          }

          // 显示使用率
          if (currentAccountUsage) {
            const usagePercent = account.usage || account.usagePercent || account.usage_percent || 0;
            let usageColor = '';

            if (usagePercent >= 90) {
              usageColor = '#ef4444';
            } else if (usagePercent >= 70) {
              usageColor = '#f59e0b';
            } else if (usagePercent >= 50) {
              usageColor = '#eab308';
            }

            currentAccountUsage.textContent = `${usagePercent}%`;
            currentAccountUsage.style.color = usageColor;
          }

          // 显示到期时间
          if (currentAccountExpires) {
            if (account.expiresAt) {
              const expiresDate = new Date(account.expiresAt);
              const now = new Date();
              const daysLeft = Math.ceil((expiresDate - now) / (1000 * 60 * 60 * 24));

              let expiresText = '';
              let expiresColor = '';

              if (daysLeft < 0) {
                expiresText = '已过期';
                expiresColor = '#ef4444';
              } else if (daysLeft === 0) {
                expiresText = '今天到期';
                expiresColor = '#f59e0b';
              } else if (daysLeft <= 7) {
                expiresText = `${daysLeft}天后`;
                expiresColor = '#f59e0b';
              } else {
                expiresText = expiresDate.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
              }

              currentAccountExpires.textContent = expiresText;
              currentAccountExpires.style.color = expiresColor;
            } else {
              currentAccountExpires.textContent = '--';
            }
          }
        } else {
          // 未找到账号
          if (currentAccountCredits) {
            currentAccountCredits.textContent = '不在列表';
            currentAccountCredits.style.color = '#f59e0b';
          }
          if (currentAccountUsedCredits) {
            currentAccountUsedCredits.textContent = '--';
          }
          if (currentAccountUsage) {
            currentAccountUsage.textContent = '--';
          }
          if (currentAccountExpires) {
            currentAccountExpires.textContent = '--';
          }
          if (currentAccountType) {
            currentAccountType.textContent = '--';
            currentAccountType.classList.remove('free', 'enterprise', 'teams', 'trial');
          }
          // 重置进度条
          const creditsProgressBar = document.getElementById('creditsProgressBar');
          if (creditsProgressBar) creditsProgressBar.style.width = '0%';
          // 更新状态指示点为离线
          const statusDot = document.getElementById('loginStatusDot');
          if (statusDot) statusDot.classList.add('offline');
        }
      } catch (error) {
        console.error('读取账号详情失败:', error);
        // 读取失败,显示默认值
        if (currentAccountCredits) currentAccountCredits.textContent = '--';
        if (currentAccountUsedCredits) currentAccountUsedCredits.textContent = '--';
        if (currentAccountUsage) currentAccountUsage.textContent = '--';
        if (currentAccountExpires) currentAccountExpires.textContent = '--';
        if (currentAccountType) currentAccountType.textContent = '--';
      }
    } else {
      // 没有登录信息
      if (currentAccountEmail) {
        currentAccountEmail.textContent = '未登录';
        currentAccountEmail.style.color = 'var(--text-muted)';
      }
      // 显示默认值
      if (currentAccountCredits) currentAccountCredits.textContent = '--';
      if (currentAccountUsedCredits) currentAccountUsedCredits.textContent = '--';
      if (currentAccountUsage) currentAccountUsage.textContent = '--';
      if (currentAccountExpires) currentAccountExpires.textContent = '--';
      if (currentAccountType) {
        currentAccountType.textContent = '--';
        currentAccountType.classList.remove('free', 'enterprise', 'teams', 'trial');
      }
      // 重置进度条
      const creditsProgressBar = document.getElementById('creditsProgressBar');
      if (creditsProgressBar) creditsProgressBar.style.width = '0%';
      // 更新状态指示点为离线
      const statusDot = document.getElementById('loginStatusDot');
      if (statusDot) statusDot.classList.add('offline');
    }
  } catch (error) {
    console.error('获取当前登录账号失败:', error);
    const currentAccountEmail = document.getElementById('currentAccountEmail');

    // 显示错误状态
    if (currentAccountEmail) {
      currentAccountEmail.textContent = '获取失败';
      currentAccountEmail.style.color = '#ef4444';
    }
  }
}

// 刷新当前登录账号（保留函数本身，用于手动按钮 / 切号后等场景的一次性刷新）
// 注：原 startCurrentAccountAutoRefresh / stopCurrentAccountAutoRefresh / currentAccountRefreshTimer
// 这套"每分钟自动刷新"逻辑已按用户要求移除
async function refreshCurrentAccount() {
  await getCurrentAccount();
  // 重新初始化图标
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }
}

// 初始化加载配置
window.addEventListener('DOMContentLoaded', async () => {
  // 显示当前平台信息（同时更新侧边栏和系统设置页面）
  const platform = process.platform;
  const platformMap = {
    'win32': 'Windows',
    'darwin': 'macOS',
    'linux': 'Linux'
  };
  const platformText = platformMap[platform] || platform;

  // 更新侧边栏平台信息
  const sidebarPlatformInfo = document.getElementById('sidebarPlatformInfo');
  if (sidebarPlatformInfo) {
    sidebarPlatformInfo.textContent = platformText;
  }

  // 更新系统设置页面平台信息
  const platformInfo = document.getElementById('platformInfo');
  if (platformInfo) {
    platformInfo.textContent = platformText;
  }

  // 【延迟加载】账号检测改为后台执行，避免阻塞启动
  // 应用启动后 10 秒再获取当前登录账号
  setTimeout(async () => {
    try {
      console.log('[延迟加载] 开始获取当前登录账号...');
      await getCurrentAccount();
      console.log('[延迟加载] 当前登录账号获取完成');
    } catch (error) {
      console.warn('[延迟加载] 获取当前登录账号失败（不影响应用使用）:', error.message);
    }
  }, 10000);

  // 加载"已使用账号"持久化记录
  loadUsedAccountsFromStorage();

  // 先尝试从IPC读取配置文件
  console.log('🔄 初始化：开始加载配置...');
  try {
    const result = await window.ipcRenderer.invoke('load-windsurf-config');
    console.log('📦 IPC 配置加载结果:', result);
    if (result.success && result.config) {
      currentConfig = result.config;
      console.log('✅ 从 IPC 加载配置成功:', currentConfig);
      // 同步到localStorage
      localStorage.setItem('windsurfConfig', JSON.stringify(currentConfig));
      
      // 同步并应用主题
      if (currentConfig.theme) {
          console.log('🔄 初始化：从配置中应用主题:', currentConfig.theme);
          localStorage.setItem('xinghuo_app_theme', currentConfig.theme);
          if (typeof applyTheme === 'function') applyTheme(currentConfig.theme, false);
      }
      
      // 同步并应用模式
      if (currentConfig.mode) {
          console.log('🔄 初始化：从配置中应用模式:', currentConfig.mode);
          localStorage.setItem('xinghuo_app_mode', currentConfig.mode);
          if (typeof applyAppMode === 'function') applyAppMode(currentConfig.mode, false);
      }
      
      console.log('💾 配置已同步到 localStorage');
    } else {
      console.log('⚠️ IPC 配置加载失败，尝试从 localStorage 读取');
      // 如果文件读取失败，尝试从localStorage读取
      const saved = localStorage.getItem('windsurfConfig');
      if (saved) {
        currentConfig = JSON.parse(saved);
        console.log('✅ 从 localStorage 加载配置成功:', currentConfig);
        if (currentConfig.theme) {
            localStorage.setItem('xinghuo_app_theme', currentConfig.theme);
            if (typeof applyTheme === 'function') applyTheme(currentConfig.theme, false);
        }
        if (currentConfig.mode) {
            localStorage.setItem('xinghuo_app_mode', currentConfig.mode);
            if (typeof applyAppMode === 'function') applyAppMode(currentConfig.mode, false);
        }
      } else {
        console.log('⚠️ localStorage 中也没有配置，使用默认配置');
      }
    }
  } catch (error) {
    console.error('❌ 从IPC读取配置失败:', error);
    // 降级到localStorage
    const saved = localStorage.getItem('windsurfConfig');
    if (saved) {
      currentConfig = JSON.parse(saved);
      console.log('✅ 降级到 localStorage 配置成功');
      if (currentConfig.theme) {
          localStorage.setItem('xinghuo_app_theme', currentConfig.theme);
          if (typeof applyTheme === 'function') applyTheme(currentConfig.theme, false);
      }
      if (currentConfig.mode) {
          localStorage.setItem('xinghuo_app_mode', currentConfig.mode);
          if (typeof applyAppMode === 'function') applyAppMode(currentConfig.mode, false);
      }
    } else {
      console.log('⚠️ 所有配置源都失败，使用默认配置');
    }
  }

  console.log('📋 当前配置状态:', currentConfig);

  // 注：原"根据配置启动当前登录账号定时刷新"已移除，仅保留 autoQueryEnabled 配置字段读写

  // 根据配置决定是否启动自动检查更新（配置加载完成后才调用）
  startAutoCheckUpdate();

  console.log('🔄 开始加载账号列表...');
  loadAccounts();

  // 启动时立即加载会员状态，确保全局数据 currentMembershipData 及时初始化
  // 使用 await 确保服务器授权验证完成后再继续
  console.log('🔄 初始化：正在同步会员授权状态...');
  await loadMembershipStatus();
});

// ==================== 右键菜单辅助函数（全局）====================

window.refreshSingleAccount = async function (email) {
  const result = await window.ipcRenderer.invoke('get-accounts');
  if (!result.success) return;

  const account = result.accounts.find(acc => acc.email === email);
  if (account && account.refreshToken && typeof window.AccountQuery !== 'undefined') {
    showToast('正在刷新...', 'info');
    const queryResult = await window.AccountQuery.queryAccount(account);
    if (queryResult.success) {
      loadAccounts(); // 重新加载列表
      showToast('刷新成功！', 'success');
    } else {
      showToast('刷新失败：' + (queryResult.error || '未知错误'), 'error');
    }
  }
};

window.switchAccountFromMenu = async function (email, password) {
  const shouldContinue = await showCustomConfirm(
    `确定切换到账号：${email} 吗？\n\n这将自动登录到 Windsurf 并使用该账号。`,
    '切换账号'
  );
  if (!shouldContinue) return;

  try {
    // 获取完整的账号信息
    const accountsResult = await window.ipcRenderer.invoke('get-accounts');
    if (!accountsResult.success || !accountsResult.accounts) {
      showToast('获取账号信息失败', 'error');
      return;
    }

    const account = accountsResult.accounts.find(acc => acc.email === email);
    if (!account) {
      showToast('未找到账号信息', 'error');
      return;
    }

    const result = await window.ipcRenderer.invoke('switch-account', account);
    if (result.success) {
      showToast(`切换成功！已切换到：${email}`, 'success');
    } else {
      showToast(`切换失败：${result.error || '未知错误'}`, 'error');
      // 路径未找到：自动引导用户手选 Windsurf.exe（保存后下次切号走 customWindsurfPath 兑底）
      if (result.needsPathSelection && window.AccountManager && typeof window.AccountManager.showWindsurfPathModal === 'function') {
        setTimeout(() => window.AccountManager.showWindsurfPathModal(), 600);
      }
    }
  } catch (error) {
    showToast(`切换失败：${error.message}`, 'error');
  }
};

window.exportSingleAccountFromMenu = async function (email, password) {
  try {
    const exportData = `邮箱: ${email}\n密码: ${password}\n`;
    const result = await window.ipcRenderer.invoke('save-file', {
      content: exportData,
      filename: `${email.replace('@', '_')}.txt`,
      filters: [
        { name: '文本文件', extensions: ['txt'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    });
    if (result.success) {
      showToast('导出成功！', 'success');
    } else if (result.error !== '用户取消了保存操作') {
      showToast('导出失败: ' + result.error, 'error');
    }
  } catch (error) {
    showToast('导出失败: ' + error.message, 'error');
  }
};

window.deleteAccountFromMenu = async function (id, email) {
  const shouldContinue = await showCustomConfirm(
    `确定删除账号：${email} 吗？`,
    '删除账号'
  );
  if (!shouldContinue) return;

  const result = await window.ipcRenderer.invoke('delete-account', id);
  if (result.success) {
    loadAccounts();
    showToast('删除成功！', 'success');
  } else {
    showToast('删除失败: ' + result.error, 'error');
  }
};

// ==================== 右键菜单函数（全局）====================
// 注意：以下右键菜单功能已迁移到 js/accountManager.js
// - showAccountContextMenu() 方法
// - 右键菜单事件绑定（在 loadAccounts 中）
// 保留此代码作为备份参考，实际不再使用

/* 已迁移到 accountManager.js
window.showAccountContextMenu = function(event, account) {
    // 移除已存在的菜单
    const existingMenu = document.getElementById('accountContextMenu');
    if (existingMenu) existingMenu.remove();
    
    const accountJson = JSON.stringify(account).replace(/"/g, '&quot;').replace(/'/g, "\\'");
    
    const menuHTML = `
      <div id="accountContextMenu" style="position: fixed; left: ${event.clientX}px; top: ${event.clientY}px; background: white; border: 1px solid #e5e5ea; border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.15); z-index: 10000; min-width: 180px;">
        <div class="context-menu-item" onclick="showAccountDetailsModal(${accountJson}); document.getElementById('accountContextMenu').remove();">
          <i data-lucide="eye" style="width: 16px; height: 16px;"></i>
          <span>查看详情</span>
        </div>
        ${account.refreshToken ? `
        <div class="context-menu-item" onclick="window.refreshSingleAccount('${account.email}'); document.getElementById('accountContextMenu').remove();">
          <i data-lucide="refresh-cw" style="width: 16px; height: 16px;"></i>
          <span>刷新积分</span>
        </div>
        ` : ''}
        <div class="context-menu-divider"></div>
        <div class="context-menu-item" onclick="window.switchAccountFromMenu('${account.email}', '${account.password}'); document.getElementById('accountContextMenu').remove();">
          <i data-lucide="repeat" style="width: 16px; height: 16px;"></i>
          <span>切换账号</span>
        </div>
        <div class="context-menu-item" onclick="window.exportSingleAccountFromMenu('${account.email}', '${account.password}'); document.getElementById('accountContextMenu').remove();">
          <i data-lucide="download" style="width: 16px; height: 16px;"></i>
          <span>导出账号</span>
        </div>
        <div class="context-menu-divider"></div>
        <div class="context-menu-item" onclick="navigator.clipboard.writeText('${account.email}'); showToast('邮箱已复制', 'success'); document.getElementById('accountContextMenu').remove();">
          <i data-lucide="mail" style="width: 16px; height: 16px;"></i>
          <span>复制邮箱</span>
        </div>
        <div class="context-menu-item" onclick="navigator.clipboard.writeText('${account.password}'); showToast('密码已复制', 'success'); document.getElementById('accountContextMenu').remove();">
          <i data-lucide="key" style="width: 16px; height: 16px;"></i>
          <span>复制密码</span>
        </div>
        ${account.apiKey ? `
        <div class="context-menu-item" onclick="navigator.clipboard.writeText('${account.apiKey}'); showToast('API Key 已复制', 'success'); document.getElementById('accountContextMenu').remove();">
          <i data-lucide="code" style="width: 16px; height: 16px;"></i>
          <span>复制 API Key</span>
        </div>
        ` : ''}
        ${account.refreshToken ? `
        <div class="context-menu-item" onclick="navigator.clipboard.writeText('${account.refreshToken}'); showToast('Refresh Token 已复制', 'success'); document.getElementById('accountContextMenu').remove();">
          <i data-lucide="shield" style="width: 16px; height: 16px;"></i>
          <span>复制 Refresh Token</span>
        </div>
        ` : ''}
        <div class="context-menu-divider"></div>
        <div class="context-menu-item" style="color: #ff3b30;" onclick="window.deleteAccountFromMenu('${account.id}', '${account.email}'); document.getElementById('accountContextMenu').remove();">
          <i data-lucide="trash-2" style="width: 16px; height: 16px;"></i>
          <span>删除账号</span>
        </div>
      </div>
    `;
    
    document.body.insertAdjacentHTML('beforeend', menuHTML);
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
  };
*/
// 以上右键菜单功能已注释，实际使用 js/accountManager.js 中的实现

// ==================== 外部链接处理（全局）====================

// 处理外部链接，在系统默认浏览器中打开
// shell 已在文件顶部声明
document.addEventListener('click', (e) => {
  const target = e.target.closest('a[target="_blank"]');
  if (target && target.href) {
    e.preventDefault();
    shell.openExternal(target.href);
  }
});

// ==================== 批量刷新积分 ====================

// 注：原 10 分钟全局冷却（BATCH_REFRESH_COOLDOWN_MS / _checkBatchRefreshCooldown / _markBatchRefreshDone）
// 已按用户要求移除，用户随时可重复点击批量刷新

/**
 * 批量刷新选中账号积分（只对选中的账号有效）
 */
async function batchRefreshAllCredits() {
  const btn = document.getElementById('batchRefreshCreditsBtn');

  try {
    // 获取选中的账号
    const selectedAccounts = await AccountManager.getSelectedAccounts();

    if (selectedAccounts.length === 0) {
      showToast('请先选择要刷新积分的账号（勾选复选框）', 'warning');
      return;
    }

    // 禁用按钮，显示加载状态
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader" style="width: 14px; height: 14px; animation: spin 1s linear infinite;"></i> 刷新中...';
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    // 使用选中的账号
    const accounts = selectedAccounts.filter(acc => acc && acc.email);
    if (accounts.length === 0) {
      showToast('选中的账号中没有可刷新的账号', 'warning');
      return;
    }

    // 过滤出有refreshToken的账号
    const validAccounts = accounts.filter(acc => acc.refreshToken);
    if (validAccounts.length === 0) {
      showToast('没有可刷新的账号（需要有Refresh Token）', 'warning');
      return;
    }

    showToast(`开始刷新 ${validAccounts.length} 个账号的积分...`, 'info');

    // 使用AccountQuery批量查询
    let successCount = 0;
    let failCount = 0;
    // 收集错误信息，用于检测网络问题
    const failErrors = [];

    for (let i = 0; i < validAccounts.length; i++) {
      const account = validAccounts[i];

      try {
        // 查询账号积分
        const queryResult = await window.AccountQuery.queryAccount(account);

        if (queryResult.success) {
          // 更新账号信息到本地存储
          const updateData = {
            id: account.id,
            type: queryResult.planName,
            // 新版配额字段（日配额/周配额百分比）
            dailyQuotaRemainingPercent: queryResult.dailyQuotaRemainingPercent,
            weeklyQuotaRemainingPercent: queryResult.weeklyQuotaRemainingPercent,
            dailyQuotaResetAtUnix: queryResult.dailyQuotaResetAtUnix,
            weeklyQuotaResetAtUnix: queryResult.weeklyQuotaResetAtUnix,
            billingStrategy: queryResult.billingStrategy,
            // 配额上限
            availablePromptCredits: queryResult.availablePromptCredits,
            availableFlowCredits: queryResult.availableFlowCredits,
            monthlyPromptCredits: queryResult.monthlyPromptCredits,
            monthlyFlowCredits: queryResult.monthlyFlowCredits,
            // 超额余额（微美元）— 来自 GetPlanStatus 或 Devin Extra 合并
            overageBalanceMicros: queryResult.overageBalanceMicros ?? 0,
            // 兼容旧版字段
            credits: queryResult.totalCredits,
            usedCredits: queryResult.usedCredits,
            totalCredits: queryResult.totalCredits,
            usage: queryResult.usagePercentage,
            // 完整套餐信息
            planInfo: queryResult.planInfo || null,
            planStart: queryResult.planStart || null,
            queryUpdatedAt: new Date().toISOString()
          };

          // 如果刷新了Token，保存新的Token信息
          if (queryResult.newTokenData) {
            updateData.idToken = queryResult.newTokenData.idToken;
            updateData.idTokenExpiresAt = queryResult.newTokenData.idTokenExpiresAt;
            updateData.refreshToken = queryResult.newTokenData.refreshToken;
          }

          // 只有当expiresAt有值时才更新
          if (queryResult.expiresAt) {
            updateData.expiresAt = queryResult.expiresAt;
          }

          await window.ipcRenderer.invoke('update-account', updateData);
          successCount++;
        } else {
          console.warn(`[刷新积分] ${account.email} 失败: ${queryResult.error}`);
          failErrors.push(queryResult.error || '未知错误');
          failCount++;
        }
      } catch (error) {
        console.error(`[刷新积分] ${account.email} 异常:`, error);
        failErrors.push(error.message || '未知异常');
        failCount++;
      }

      // 更新按钮显示进度
      if (btn) {
        btn.innerHTML = `<i data-lucide="loader" style="width: 14px; height: 14px; animation: spin 1s linear infinite;"></i> ${i + 1}/${validAccounts.length}`;
        if (typeof lucide !== 'undefined') lucide.createIcons();
      }

      // 延迟避免请求过快（最后一个不延迟）
      if (i < validAccounts.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }

    // 重新加载账号列表以刷新UI
    if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
      await AccountManager.loadAccounts();
    } else if (typeof loadAccounts === 'function') {
      await loadAccounts();
    }

    // 注：原 _markBatchRefreshDone() 10 分钟冷却标记已移除

    // 显示结果
    if (failCount === 0) {
      showToast(`积分刷新完成！成功 ${successCount} 个`, 'success');
    } else {
      showToast(`积分刷新完成！成功 ${successCount} 个，失败 ${failCount} 个`, 'warning');

      // 检测是否为网络问题（双通道竞速都失败 = 被墙）
      const networkKeywords = ['ENOTFOUND', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNRESET', 'ECONNABORTED',
        '无法连接', 'network', 'Network', 'timeout', 'socket hang up', 'connect EHOSTUNREACH',
        'getaddrinfo', 'fetch failed', 'request failed', 'ERR_NETWORK', 'ERR_CONNECTION'];
      const hasNetworkError = failErrors.some(err =>
        networkKeywords.some(kw => err.includes(kw))
      );
      // 如果全部失败或大部分失败且包含网络关键词，弹出网络问题提示
      if (hasNetworkError || (successCount === 0 && failCount > 0)) {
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
    showToast('批量刷新积分失败: ' + error.message, 'error');
  } finally {
    // 恢复按钮
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="coins" style="width: 14px; height: 14px;"></i> 刷新积分';
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }
  }
}

// ==================== 批量获取所有Token ====================

/**
 * 批量获取选中账号Token（只对选中的账号有效）
 */
async function batchGetAllTokens() {
  try {
    // 获取选中的账号
    const selectedAccounts = await AccountManager.getSelectedAccounts();

    if (selectedAccounts.length === 0) {
      showToast('请先选择要获取Token的账号（勾选复选框）', 'warning');
      return;
    }

    // 筛选出有邮箱密码的账号
    const accountsWithCredentials = selectedAccounts.filter(acc => acc && acc.email && acc.password);

    if (accountsWithCredentials.length === 0) {
      showToast('选中的账号中没有可获取Token的账号（需要邮箱和密码）', 'warning');
      return;
    }

    // 禁用按钮
    const btn = document.getElementById('batchGetAllTokensBtn');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<i data-lucide="loader" style="width: 16px; height: 16px; animation: spin 1s linear infinite;"></i> 处理中...';
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    // 显示进度弹窗
    showBatchTokenProgressModal();

    // 获取选中账号的ID列表
    const selectedAccountIds = accountsWithCredentials.map(acc => acc.id);

    // 调用主进程处理，传递选中的账号ID列表
    const result = await ipcRenderer.invoke('batch-get-all-tokens', selectedAccountIds);

    if (!result.success) {
      showToast(result.error || '批量获取Token失败', 'error');
      closeBatchTokenProgressModal();
    }

  } catch (error) {
    console.error('批量获取Token失败:', error);
    showToast('批量获取Token失败: ' + error.message, 'error');
    closeBatchTokenProgressModal();
  } finally {
    // 恢复按钮
    const btn = document.getElementById('batchGetAllTokensBtn');
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<i data-lucide="key" style="width: 16px; height: 16px;"></i> 获取Token';
      if (typeof lucide !== 'undefined') lucide.createIcons();
    }
  }
}

/**
 * 显示批量获取Token进度弹窗
 */
function showBatchTokenProgressModal() {
  const modal = document.getElementById('batchTokenProgressModal');
  if (modal) {
    // 重置状态
    document.getElementById('batchTokenProgressText').textContent = '0/0';
    document.getElementById('batchTokenProgressFill').style.width = '0%';
    document.getElementById('batchTokenCurrentEmail').textContent = '等待开始...';
    document.getElementById('batchTokenSuccessCount').textContent = '0';
    document.getElementById('batchTokenFailCount').textContent = '0';
    document.getElementById('batchTokenTotalCount').textContent = '0';
    document.getElementById('batchTokenLogContainer').innerHTML = '<div>正在启动...</div>';

    modal.style.display = 'flex';
    setTimeout(() => modal.classList.add('active'), 10);
    if (typeof lucide !== 'undefined') lucide.createIcons();
  }
}

/**
 * 关闭批量获取Token进度弹窗（仅关闭UI，不取消任务）
 */
async function closeBatchTokenProgressModal() {
  const modal = document.getElementById('batchTokenProgressModal');
  if (modal) {
    modal.classList.remove('active');
    setTimeout(() => {
      modal.style.display = 'none';
    }, 200);
  }

  // 刷新账号列表
  if (typeof loadAccounts === 'function') {
    loadAccounts();
  }
}

/**
 * 点击"后台继续"按钮 - 只关闭弹窗，任务继续在后台执行
 */
function continueBatchTokenInBackground() {
  console.log('用户选择后台继续，关闭弹窗但任务继续执行');
  showToast('任务将在后台继续执行，完成后会自动刷新账号列表', 'info');

  // 只关闭弹窗，不取消任务
  closeBatchTokenProgressModal();
}

/**
 * 点击"取消"按钮 - 取消任务并关闭弹窗
 */
async function cancelBatchTokenProgress() {
  // 发送取消请求到主进程
  try {
    await ipcRenderer.invoke('cancel-batch-get-tokens');
    console.log('已发送取消批量获取Token请求');
    showToast('已取消批量获取Token', 'info');
  } catch (error) {
    console.error('取消批量获取Token失败:', error);
  }

  // 关闭弹窗
  closeBatchTokenProgressModal();
}

/**
 * 添加日志到批量Token日志容器
 */
function addBatchTokenLog(message, type = 'info') {
  const container = document.getElementById('batchTokenLogContainer');
  if (!container) return;

  const colors = {
    info: '#f5f5f7',
    success: '#4caf50',
    error: '#f44336',
    warning: '#ff9800'
  };

  const timestamp = new Date().toLocaleTimeString();
  const logEntry = document.createElement('div');
  logEntry.style.color = colors[type] || colors.info;
  logEntry.style.marginBottom = '4px';
  logEntry.textContent = `[${timestamp}] ${message}`;

  container.appendChild(logEntry);
  container.scrollTop = container.scrollHeight;
}

// ===== 公告管理功能 =====

// API 配置 - 服务器地址（支持自动回退）
const ANNOUNCEMENT_API_URL = 'https://api.wffree.icu/api/client/announcements';
const ANNOUNCEMENT_FALLBACK_API_URL = 'https://api1.wffree.icu/api/client/announcements';

// 当前使用的公告 API URL（用于回退机制）
let currentAnnouncementApiUrl = ANNOUNCEMENT_API_URL;
// 公告 API 失败计数
let announcementApiFailCount = 0;
// 公告 API 恢复检测时间（5分钟后尝试恢复主 API）
const ANNOUNCEMENT_RECOVERY_INTERVAL = 5 * 60 * 1000;
let lastAnnouncementFallbackTime = 0;

/**
 * 获取当前应使用的公告 API URL（支持自动回退）
 */
function getAnnouncementApiUrl() {
  // 如果当前使用备用 API 且距离上次切换超过恢复间隔，尝试恢复主 API
  if (currentAnnouncementApiUrl === ANNOUNCEMENT_FALLBACK_API_URL &&
    Date.now() - lastAnnouncementFallbackTime > ANNOUNCEMENT_RECOVERY_INTERVAL) {
    console.log('[Announcements] 尝试恢复主 API...');
    currentAnnouncementApiUrl = ANNOUNCEMENT_API_URL;
    announcementApiFailCount = 0;
  }
  return currentAnnouncementApiUrl;
}

/**
 * 标记公告 API 请求失败，触发回退逻辑
 */
function markAnnouncementApiFailure() {
  announcementApiFailCount++;
  // 连续失败 2 次后切换到备用 API
  if (currentAnnouncementApiUrl === ANNOUNCEMENT_API_URL && announcementApiFailCount >= 2) {
    console.log('[Announcements] 主 API 连续失败，切换到备用 API: ' + ANNOUNCEMENT_FALLBACK_API_URL);
    currentAnnouncementApiUrl = ANNOUNCEMENT_FALLBACK_API_URL;
    lastAnnouncementFallbackTime = Date.now();
    announcementApiFailCount = 0;
  }
}

/**
 * 标记公告 API 请求成功，重置失败计数
 */
function markAnnouncementApiSuccess() {
  announcementApiFailCount = 0;
  // 搭便车：软件 API 连通成功，尝试上传积压的错误日志
  if (typeof uploadPendingErrorLogs === 'function') {
    uploadPendingErrorLogs();
  }
}

// 全局存储公告数据
let announcementsData = [];
let systemAnnouncement = null; // ID=1 的系统公告
let tempAnnouncements = []; // ID>1 的临时公告
let currentModalAnnouncements = []; // 当前模态框中显示的公告

// 公告API封装（适配主项目的IPC调用方式）
const announcementAPI = {
  getAnnouncements: (apiUrl) => window.ipcRenderer.invoke('get-announcements', apiUrl),
  markAnnouncementRead: (announcementId) => window.ipcRenderer.invoke('mark-announcement-read', announcementId),
  markAnnouncementDismissed: (announcement) => window.ipcRenderer.invoke('mark-announcement-dismissed', announcement),
  isAnnouncementDismissed: (announcement) => window.ipcRenderer.invoke('is-announcement-dismissed', announcement),
  getUnreadAnnouncementsCount: () => window.ipcRenderer.invoke('get-unread-announcements-count'),
  openExternal: (url) => window.ipcRenderer.invoke('open-external-url', url)
};

// 初始加载公告（延迟执行，避免阻塞）
setTimeout(() => {
  loadAnnouncements();
}, 500);

// 定期检查公告更新（每5分钟检查一次）
setInterval(() => {
  loadAnnouncements();
}, 5 * 60 * 1000);

// 加载公告（完全异步，不阻塞）
function loadAnnouncements() {
  // 异步获取公告，不阻塞主线程（使用动态 API URL）
  return announcementAPI.getAnnouncements(getAnnouncementApiUrl()).then(result => {
    // 请求成功，重置失败计数
    markAnnouncementApiSuccess();

    if (result && result.success && result.data) {
      announcementsData = result.data;

      // 分类公告: ID=1 是系统公告, ID>1 是临时公告
      systemAnnouncement = announcementsData.find(a => a.id === 1);
      tempAnnouncements = announcementsData.filter(a => a.id > 1).sort((a, b) => a.id - b.id);

      // 渲染公告页面
      renderAnnouncementsPage();

      // 异步更新未读数量徽章
      updateUnreadBadge().catch(err => { });

      // 保存新公告和内容变化的公告ID，用于置顶显示
      window._newAnnouncementIds = result.newAnnouncementIds || [];
      window._contentChangedIds = result.contentChangedIds || [];

      // 检查是否有新公告或内容变化的公告（包括所有公告，不仅仅是临时公告）
      if (result.hasNewAnnouncements) {
        // 收集需要显示的公告 ID（包括所有公告）
        let idsToShow = [];

        // 新公告（所有公告）
        if (result.newAnnouncementIds) {
          idsToShow = [...idsToShow, ...result.newAnnouncementIds];
        }

        // 内容变化的公告（所有公告）
        if (result.contentChangedIds) {
          // 去重并合并
          result.contentChangedIds.forEach(id => {
            if (!idsToShow.includes(id)) {
              idsToShow.push(id);
            }
          });
        }

        // 如果有需要显示的公告，直接弹出模态框
        if (idsToShow.length > 0) {
          // 检查这些公告是否已被关闭（基于内容哈希）
          filterUndismissedAnnouncements(idsToShow).then(filteredIds => {
            if (filteredIds.length > 0) {
              // 显示所有需要显示的公告（包括系统公告和临时公告）
              const allAnnouncementsToShow = announcementsData.filter(a => filteredIds.includes(a.id));
              showTempAnnouncementsModal(filteredIds);
            }
          });
        }
      } else {
        // 没有新公告，清空置顶标记
        window._newAnnouncementIds = [];
        window._contentChangedIds = [];
      }
    } else if (result && !result.success) {
      // 加载失败,显示空状态（不触发回退，因为这是业务级别失败）
      renderEmptyAnnouncements(result.message || '暂无公告');
    }
  }).catch(error => {
    // 网络错误，标记失败触发回退逻辑
    markAnnouncementApiFailure();
    renderEmptyAnnouncements('加载公告失败');
  });
}

// 渲染公告页面
function renderAnnouncementsPage() {
  const container = document.getElementById('announcements-content');
  if (!container) return;

  if (!announcementsData || announcementsData.length === 0) {
    renderEmptyAnnouncements('暂无公告');
    return;
  }

  // 过滤掉"购买提示"（它不是公告，只是借用了公告表存储）
  let sortedAnnouncements = [...announcementsData]
    .filter(a => a.title !== '购买提示');

  // 获取需要置顶的公告ID（新公告和内容变化的公告）
  const priorityIds = [];
  if (window._newAnnouncementIds) {
    priorityIds.push(...window._newAnnouncementIds);
  }
  if (window._contentChangedIds) {
    priorityIds.push(...window._contentChangedIds);
  }

  // 如果有需要置顶的公告，将它们排在前面
  if (priorityIds.length > 0) {
    const priorityAnnouncements = sortedAnnouncements.filter(a => priorityIds.includes(a.id));
    const otherAnnouncements = sortedAnnouncements.filter(a => !priorityIds.includes(a.id));
    // 置顶的公告按ID排序，其他公告也按ID排序
    priorityAnnouncements.sort((a, b) => a.id - b.id);
    otherAnnouncements.sort((a, b) => a.id - b.id);
    sortedAnnouncements = [...priorityAnnouncements, ...otherAnnouncements];
  } else {
    // 没有需要置顶的公告，按ID排序
    sortedAnnouncements.sort((a, b) => a.id - b.id);
  }

  // 如果过滤后没有公告,显示空状态
  if (sortedAnnouncements.length === 0) {
    renderEmptyAnnouncements('暂无公告');
    return;
  }

  // 渲染过滤后的公告
  container.innerHTML = sortedAnnouncements.map(announcement =>
    renderAnnouncementCard(announcement)
  ).join('');

  // 重新渲染图标
  try {
    if (window.lucide && window.lucide.createIcons) {
      window.lucide.createIcons();
    }
  } catch (e) { }

  // 绑定链接点击事件
  bindAnnouncementLinks();
}

// 渲染单个公告卡片
function renderAnnouncementCard(announcement) {
  const { id, title, content, link_url, link_text } = announcement;

  const hasLink = link_url && link_url.trim();
  const linkBtnText = link_text || '查看详情';

  return `
    <div class="announcement-card" data-id="${id}" style="background: var(--glass-bg, rgba(255, 255, 255, 0.65)); backdrop-filter: blur(8px); border-radius: var(--radius-md, 16px); padding: 16px; margin-bottom: 12px; border: 1px solid var(--glass-border, rgba(255, 255, 255, 0.5)); box-shadow: var(--glass-shadow, 0 8px 32px 0 rgba(31, 38, 135, 0.05));">
      <div class="announcement-header" style="display: flex; align-items: center; gap: 12px; margin-bottom: 12px;">
        <div class="announcement-icon" style="width: 24px; height: 24px; color: var(--primary, #8DA399);">
          <i data-lucide="megaphone"></i>
        </div>
        <div class="announcement-title" style="flex: 1; font-weight: 600; font-size: 16px; color: var(--text-main, #4A4A4A);">${escapeHtml(title)}</div>
      </div>
      <div class="announcement-content" style="color: var(--text-main, #4A4A4A); line-height: 1.6; margin-bottom: 12px; white-space: pre-wrap;">${escapeHtml(content)}</div>
      ${hasLink ? `
        <a href="${escapeHtml(link_url)}" class="announcement-link" style="display: inline-flex; align-items: center; gap: 6px; color: var(--primary, #8DA399); text-decoration: none; font-size: 14px; cursor: pointer;">
          <i data-lucide="external-link" style="width: 16px; height: 16px;"></i>
          <span>${escapeHtml(linkBtnText)}</span>
        </a>
      ` : ''}
    </div>
  `;
}

// 渲染空状态
function renderEmptyAnnouncements(message) {
  const container = document.getElementById('announcements-content');
  if (!container) return;
  container.innerHTML = `
    <div class="empty-state" style="text-align: center; padding: 60px 20px; color: var(--text-muted, #999999);">
      <i data-lucide="inbox" style="width: 48px; height: 48px; margin-bottom: 16px; opacity: 0.5;"></i>
      <p style="font-size: 14px;">${escapeHtml(message || '暂无公告')}</p>
    </div>
  `;
  try {
    if (window.lucide && window.lucide.createIcons) {
      window.lucide.createIcons();
    }
  } catch (e) { }
}

// 显示临时公告弹窗
function showTempAnnouncementsModal(announcementIds = null) {
  // 如果指定了 ID 列表,显示这些公告（包括系统公告和临时公告）
  let announcementsToShow = [];

  if (announcementIds && announcementIds.length > 0) {
    announcementsToShow = announcementsData.filter(a => announcementIds.includes(a.id));
  } else {
    // 如果没有指定ID，显示所有临时公告
    announcementsToShow = tempAnnouncements;
  }

  const modal = document.getElementById('announcement-modal');
  const modalContent = document.getElementById('announcement-modal-content');
  const modalTitle = document.getElementById('announcement-modal-title');

  if (!modal || !modalContent || !modalTitle) {
    console.error('公告弹窗元素未找到');
    return;
  }

  if (announcementsToShow.length === 0) {
    // 没有公告,显示提示
    modalTitle.textContent = '暂无新公告';
    modalContent.innerHTML = `
      <div class="empty-state" style="text-align: center; padding: 40px 20px;">
        <i data-lucide="inbox" style="width: 48px; height: 48px; margin-bottom: 16px; opacity: 0.5;"></i>
        <p>暂时没有新的公告</p>
      </div>
    `;
    // 使用classList添加show类来显示弹窗（参考demo实现）
    modal.classList.add('show');
    try {
      if (window.lucide && window.lucide.createIcons) {
        window.lucide.createIcons();
      }
    } catch (e) { }
    return;
  }

  // 保存当前显示的公告
  currentModalAnnouncements = announcementsToShow;

  modalTitle.textContent = announcementsToShow.length > 1
    ? `系统通知 (${announcementsToShow.length} 条)`
    : '系统通知';

  modalContent.innerHTML = announcementsToShow.map(a => renderAnnouncementCard(a)).join('');

  // 使用classList添加show类来显示弹窗（参考demo实现）
  modal.classList.add('show');

  // 重新渲染图标
  try {
    if (window.lucide && window.lucide.createIcons) {
      window.lucide.createIcons();
    }
  } catch (e) { }

  // 绑定链接点击事件
  bindAnnouncementLinks();

  // 标记所有弹出的公告为已读
  announcementsToShow.forEach(a => markAnnouncementAsRead(a.id));

  // 更新红点提醒
  updateUnreadBadge().catch(() => { });
}

// 关闭公告弹窗
async function closeAnnouncementModal() {
  const modal = document.getElementById('announcement-modal');
  if (!modal) return;

  // 标记当前模态框中显示的公告为已关闭
  if (currentModalAnnouncements && currentModalAnnouncements.length > 0) {
    for (const announcement of currentModalAnnouncements) {
      try {
        await announcementAPI.markAnnouncementDismissed(announcement);
      } catch (error) {
        // 忽略错误
      }
    }
    // 清空当前显示列表
    currentModalAnnouncements = [];
  }

  // 使用classList移除show类来隐藏弹窗（参考demo实现）
  modal.classList.remove('show');
}

// 标记公告为已读
async function markAnnouncementAsRead(announcementId) {
  try {
    await announcementAPI.markAnnouncementRead(announcementId);
    await updateUnreadBadge();
  } catch (error) {
    // 忽略错误
  }
}

// 更新未读徽章和红点提醒
async function updateUnreadBadge() {
  try {
    const result = await announcementAPI.getUnreadAnnouncementsCount();

    if (result && result.success) {
      const count = result.data || 0;
      const hasUnread = count > 0;

      // 更新铃铛徽章（数字）
      const bellBadge = document.getElementById('announcement-badge');
      if (bellBadge) {
        if (count > 0) {
          bellBadge.textContent = count > 99 ? '99+' : count;
          bellBadge.style.display = 'flex';
        } else {
          bellBadge.style.display = 'none';
        }
      }

      // 更新铃铛红点提醒
      const bellBtn = document.getElementById('announcement-bell-btn');
      if (bellBtn) {
        let bellDot = bellBtn.querySelector('.announcement-dot');
        if (hasUnread && !bellDot) {
          bellDot = document.createElement('span');
          bellDot.className = 'announcement-dot';
          bellDot.style.cssText = 'position: absolute; top: 4px; right: 4px; width: 8px; height: 8px; background: #ff3b30; border-radius: 50%; border: 2px solid var(--bg-sidebar, rgba(255, 255, 255, 0.4)); z-index: 10;';
          bellBtn.appendChild(bellDot);
        } else if (!hasUnread && bellDot) {
          bellDot.remove();
        }
      }

      // 更新导航栏【公告】项红点提醒
      const navAnnouncementItem = document.querySelector('.nav-item[onclick*="announcements"]');
      if (navAnnouncementItem) {
        let navDot = navAnnouncementItem.querySelector('.announcement-dot');
        if (hasUnread && !navDot) {
          navDot = document.createElement('span');
          navDot.className = 'announcement-dot';
          navDot.style.cssText = 'position: absolute; top: 8px; right: 8px; width: 8px; height: 8px; background: #ff3b30; border-radius: 50%; z-index: 10;';
          navAnnouncementItem.style.position = 'relative';
          navAnnouncementItem.appendChild(navDot);
        } else if (!hasUnread && navDot) {
          navDot.remove();
        }
      }
    }
  } catch (error) {
    // 忽略错误
  }
}

// 绑定公告链接点击事件（防止重复绑定）
function bindAnnouncementLinks() {
  const links = document.querySelectorAll('.announcement-link');
  links.forEach(link => {
    // 跳过已绑定事件的链接，避免重复绑定导致打开多个网页
    if (link.dataset.bound === 'true') return;
    link.dataset.bound = 'true';

    link.addEventListener('click', (e) => {
      // 在浏览器中打开链接
      e.preventDefault();
      const url = link.getAttribute('href');
      if (url) {
        announcementAPI.openExternal(url).catch(err => {
          if (typeof showCustomAlert === 'function') {
            showCustomAlert('无法打开链接: ' + (err.message || '未知错误'), 'error');
          }
        });
      }
    });
  });
}

// 过滤未关闭的公告
async function filterUndismissedAnnouncements(announcementIds) {
  const filteredIds = [];

  for (const id of announcementIds) {
    const announcement = announcementsData.find(a => a.id === id);
    if (announcement) {
      try {
        const result = await announcementAPI.isAnnouncementDismissed(announcement);
        // 如果未关闭，添加到显示列表
        if (!result || !result.success || !result.data) {
          filteredIds.push(id);
        }
      } catch (error) {
        // 出错时默认显示
        filteredIds.push(id);
      }
    }
  }

  return filteredIds;
}

// 格式化公告时间
function formatAnnouncementTime(isoString) {
  if (!isoString) return '-';
  try {
    const date = new Date(isoString);
    const now = new Date();
    const diff = now - date;

    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (minutes < 1) return '刚刚';
    if (minutes < 60) return `${minutes}分钟前`;
    if (hours < 24) return `${hours}小时前`;
    if (days < 7) return `${days}天前`;

    return date.toLocaleDateString('zh-CN');
  } catch (error) {
    return '-';
  }
}

// HTML 转义函数
function escapeHtml(unsafe) {
  if (!unsafe) return '';
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// 点击铃铛 - 直接弹出所有公告（参考demo实现）
function openAnnouncementsBell() {
  console.log('点击铃铛按钮');
  // 显示所有临时公告 (ID>1)，参考demo的实现
  if (tempAnnouncements && tempAnnouncements.length > 0) {
    showTempAnnouncementsModal();
  } else {
    // 没有临时公告,显示提示
    showTempAnnouncementsModal([]);
  }
}

// 绑定公告弹窗关闭按钮事件和铃铛按钮事件（参考demo实现）
// 使用idle回调延迟绑定，确保DOM已加载
const idle = window.requestIdleCallback || (fn => setTimeout(fn, 1));

idle(() => {
  // 定义事件映射（参考demo的实现方式）
  const announcementBindings = {
    'announcement-bell-btn': ['click', openAnnouncementsBell],
    'announcement-modal-close': ['click', closeAnnouncementModal],
    'announcement-modal-confirm': ['click', closeAnnouncementModal]
  };

  // 批量绑定事件
  for (const [id, [event, handler]] of Object.entries(announcementBindings)) {
    const element = document.getElementById(id);
    if (element) {
      element.addEventListener(event, handler);
      console.log(`已绑定事件: ${id} - ${event}`);
    } else {
      console.warn(`未找到元素: ${id}`);
    }
  }
});

// 监听批量Token进度更新
ipcRenderer.on('batch-token-progress', (event, data) => {
  const { current, total, email, status, error } = data;

  // 更新进度
  document.getElementById('batchTokenProgressText').textContent = `${current} / ${total}`;
  document.getElementById('batchTokenTotalCount').textContent = total;

  const percentage = (current / total) * 100;
  document.getElementById('batchTokenProgressFill').style.width = `${percentage}%`;

  // 更新当前处理账号
  document.getElementById('batchTokenCurrentEmail').textContent = email;

  // 更新状态
  if (status === 'processing') {
    document.getElementById('batchTokenCurrentStatus').textContent = '正在处理...';
    document.getElementById('batchTokenCurrentStatus').style.color = '#007aff';
    addBatchTokenLog(`[${current}/${total}] 开始处理: ${email}`, 'info');
  } else if (status === 'success') {
    document.getElementById('batchTokenCurrentStatus').textContent = '✅ 成功';
    document.getElementById('batchTokenCurrentStatus').style.color = '#4caf50';
    const successCount = parseInt(document.getElementById('batchTokenSuccessCount').textContent) + 1;
    document.getElementById('batchTokenSuccessCount').textContent = successCount;
    addBatchTokenLog(`[${current}/${total}] ✅ 成功: ${email}`, 'success');

    // 如果账号已更新，立即刷新账号列表（实时更新）
    if (data.accountUpdated) {
      if (typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
        AccountManager.loadAccounts().catch(err => console.error('刷新账号列表失败:', err));
      }
    }
  } else if (status === 'failed') {
    document.getElementById('batchTokenCurrentStatus').textContent = `❌ 失败: ${error || '未知错误'}`;
    document.getElementById('batchTokenCurrentStatus').style.color = '#f44336';
    const failCount = parseInt(document.getElementById('batchTokenFailCount').textContent) + 1;
    document.getElementById('batchTokenFailCount').textContent = failCount;
    addBatchTokenLog(`[${current}/${total}] ❌ 失败: ${email} - ${error || '未知错误'}`, 'error');
  }
});

// 监听批量Token日志
ipcRenderer.on('batch-token-log', (event, data) => {
  const { email, message } = data;
  addBatchTokenLog(`[${email}] ${message}`, 'info');
});

// 监听批量Token完成
ipcRenderer.on('batch-token-complete', (event, data) => {
  const { total, successCount, failCount, cancelled } = data;

  addBatchTokenLog('', 'info');

  if (cancelled) {
    // 用户取消
    addBatchTokenLog('========== 操作已取消 ==========', 'warning');
    addBatchTokenLog(`已处理: ${successCount + failCount} / ${total} 个账号`, 'info');
    addBatchTokenLog(`成功: ${successCount} 个`, 'success');
    addBatchTokenLog(`失败: ${failCount} 个`, failCount > 0 ? 'error' : 'info');
    addBatchTokenLog(`剩余: ${total - successCount - failCount} 个（已跳过）`, 'warning');

    showToast(`操作已取消！已处理 ${successCount + failCount} 个账号`, 'warning');
  } else {
    // 正常完成
    addBatchTokenLog('========== 批量获取完成 ==========', 'info');
    addBatchTokenLog(`总计: ${total} 个账号`, 'info');
    addBatchTokenLog(`成功: ${successCount} 个`, 'success');
    addBatchTokenLog(`失败: ${failCount} 个`, failCount > 0 ? 'error' : 'info');

    if (failCount === 0) {
      showToast(`批量获取完成！成功 ${successCount} 个`, 'success');
    } else {
      showToast(`批量获取完成！成功 ${successCount} 个，失败 ${failCount} 个`, 'warning');
    }
  }

  // 更新关闭按钮状态
  const closeBtn = document.getElementById('batchTokenCloseBtn');
  closeBtn.disabled = false;
  closeBtn.textContent = '关闭';
  closeBtn.className = 'btn btn-secondary'; // 恢复为普通按钮

  // 任务完成后1.5秒自动关闭弹窗
  setTimeout(() => {
    closeBatchTokenProgressModal();
  }, 1500);
});

// ===== 购买账号支付功能 =====

// 支付功能全局变量
let currentOrderId = null;
let paymentPollTimer = null;
let productsData = null;

// 加载QRCode库（本地加载）
let QRCodeLoaded = false;
function loadQRCodeLibrary() {
  return new Promise((resolve, reject) => {
    if (QRCodeLoaded || window.QRCode) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = './js/qrcode.min.js';  // 本地加载
    script.onload = () => {
      QRCodeLoaded = true;
      console.log('✅ QRCode库加载成功');
      resolve();
    };
    script.onerror = () => {
      console.error('❌ QRCode库加载失败');
      reject(new Error('无法加载QRCode库'));
    };
    document.head.appendChild(script);
  });
}

// 显示支付步骤
function showPaymentStep(step) {
  document.querySelectorAll('.payment-step').forEach(el => el.style.display = 'none');
  const stepEl = document.getElementById(`payment-step-${step}`);
  if (stepEl) stepEl.style.display = 'block';
}

// 加载购买提示
async function loadPurchaseNotice() {
  const noticeText = document.getElementById('purchase-notice-text');
  if (!noticeText) return;

  try {
    const result = await window.ipcRenderer.invoke('get-payment-notice');

    if (result.success && result.data && result.data.text) {
      // 将 \n 换行符转换为 <br> 标签以正确显示换行
      const formattedText = result.data.text.replace(/\n/g, '<br>');
      noticeText.innerHTML = formattedText;
    } else {
      noticeText.textContent = '您的网络状态存在问题，请联系客服QQ：169 106 354';
    }
  } catch (error) {
    console.error('加载购买提示失败:', error);
    noticeText.textContent = '您的网络状态存在问题，请联系客服QQ：169 106 354';
  }
}

// 加载商品列表
async function loadPaymentProducts() {
  const container = document.querySelector('.card-selection');
  if (!container) return;

  // 显示加载状态
  container.innerHTML = `
    <div class="loading-products" style="text-align: center; padding: 40px; color: #888;">
      <i data-lucide="loader" style="animation: spin 1s linear infinite;"></i>
      <p style="margin-top: 12px;">加载商品中...</p>
    </div>
  `;
  if (typeof lucide !== 'undefined' && lucide.createIcons) {
    lucide.createIcons();
  }

  try {
    const result = await window.ipcRenderer.invoke('get-payment-products');

    if (result.success && result.data && result.data.products) {
      productsData = result.data.products;
      renderProductCards();
    } else {
      // 加载失败，显示错误
      container.innerHTML = `
        <div style="text-align: center; padding: 40px; color: #e74c3c; grid-column: 1 / -1;">
          <i data-lucide="alert-circle"></i>
          <p style="margin-top: 12px;">加载商品失败: ${result.message || '请检查网络'}</p>
          <button onclick="loadPaymentProducts()" style="margin-top: 12px; padding: 8px 16px; cursor: pointer; border: 1px solid #ccc; border-radius: 8px; background: #f5f5f5;">重试</button>
        </div>
      `;
      if (typeof lucide !== 'undefined' && lucide.createIcons) {
        lucide.createIcons();
      }
    }
  } catch (error) {
    console.error('加载商品列表失败:', error);
    container.innerHTML = `
      <div style="text-align: center; padding: 40px; color: #e74c3c; grid-column: 1 / -1;">
        <i data-lucide="alert-circle"></i>
        <p style="margin-top: 12px;">加载商品失败: ${error.message || '网络错误'}</p>
        <button onclick="loadPaymentProducts()" style="margin-top: 12px; padding: 8px 16px; cursor: pointer; border: 1px solid #ccc; border-radius: 8px; background: #f5f5f5;">重试</button>
      </div>
    `;
    if (typeof lucide !== 'undefined' && lucide.createIcons) {
      lucide.createIcons();
    }
  }
}

// 渲染商品卡片
function renderProductCards() {
  const container = document.querySelector('.card-selection');
  if (!container || !productsData) return;

  // 图标映射
  const productIcons = {
    weekly: 'calendar-days',
    monthly: 'calendar',
    single: 'zap'
  };

  // 过滤掉测试商品
  const productIds = Object.keys(productsData).filter(id => id !== 'test');
  // 生成商品卡片HTML
  const cardsHtml = productIds.map(productId => {
    const product = productsData[productId];
    if (!product) return '';

    // 价格从分转换为元
    const priceYuan = (product.price / 100).toFixed(2);
    const icon = productIcons[productId] || 'package';

    return `
      <div class="card-option" data-type="${productId}">
        <div class="card-icon"><i data-lucide="${icon}"></i></div>
        <div class="card-info">
          <h4>${product.name}</h4>
        </div>
        <div class="card-price">¥${priceYuan}</div>
      </div>
    `;
  }).join('');

  // 添加"在网站购买"按钮
  const websiteBuyBtnHtml = `
    <div style="grid-column: 1 / -1; display: flex; justify-content: center; margin-top: 16px;">
      <button id="buy-on-website-btn" style="
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 24px;
        background: linear-gradient(135deg, #8DA399 0%, #7A9CA5 100%);
        color: white;
        border: none;
        border-radius: 8px;
        font-size: 14px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.3s ease;
        box-shadow: 0 2px 8px rgba(141, 163, 153, 0.3);
      " onmouseover="this.style.transform='translateY(-2px)'; this.style.boxShadow='0 4px 12px rgba(141, 163, 153, 0.4)';" 
         onmouseout="this.style.transform='translateY(0)'; this.style.boxShadow='0 2px 8px rgba(141, 163, 153, 0.3)';">
        <i data-lucide="external-link" style="width: 16px; height: 16px;"></i>
        在网站购买
      </button>
    </div>
  `;

  container.innerHTML = cardsHtml + websiteBuyBtnHtml;

  // 重新渲染图标
  if (typeof lucide !== 'undefined' && lucide.createIcons) {
    lucide.createIcons();
  }

  // 绑定点击事件
  bindProductCardEvents();

  // 绑定"在网站购买"按钮点击事件
  const buyOnWebsiteBtn = document.getElementById('buy-on-website-btn');
  if (buyOnWebsiteBtn) {
    buyOnWebsiteBtn.addEventListener('click', () => {
      // 打开外部网站
      if (window.ipcRenderer) {
        window.ipcRenderer.invoke('open-external-url', 'https://shop.wfpromax.xyz/');
      } else {
        window.open('https://shop.wfpromax.xyz/', '_blank');
      }
    });
  }
}

// 绑定商品卡片点击事件
function bindProductCardEvents() {
  document.querySelectorAll('.card-option').forEach(option => {
    option.addEventListener('click', async () => {
      // 移除其他选中状态
      document.querySelectorAll('.card-option').forEach(opt => opt.classList.remove('selected'));
      option.classList.add('selected');

      const type = option.getAttribute('data-type');
      await initiatePayment(type);
    });
  });
}

// 发起支付
async function initiatePayment(type) {
  showToast('正在创建订单...', 'info');

  try {
    const result = await window.ipcRenderer.invoke('create-payment-order', type);

    if (result.success) {
      const { order_id, pay_url, price } = result.data;
      currentOrderId = order_id;

      // 加载QRCode库并生成二维码
      await loadQRCodeLibrary();
      const canvas = document.getElementById('payment-qrcode');

      if (window.QRCode) {
        QRCode.toCanvas(canvas, pay_url, { width: 200, margin: 2 }, function (error) {
          if (error) {
            console.error('二维码生成失败:', error);
            showToast('二维码生成失败，请更换网络节点后重试', 'error');
            // 显示错误提示在二维码区域
            const qrContainer = canvas.parentElement;
            if (qrContainer) {
              qrContainer.innerHTML = `
                <div style="padding: 20px; text-align: center; min-height: 200px; display: flex; flex-direction: column; justify-content: center; align-items: center;">
                  <div style="margin-bottom: 12px; color: #ef4444; font-size: 14px; font-weight: 600;">二维码生成失败</div>
                  <div style="padding: 10px; background: rgba(255, 149, 0, 0.1); border-radius: 8px; border: 1px dashed #ff9500;">
                    <div style="font-size: 12px; color: #f59e0b; font-weight: 600; margin-bottom: 4px;">💡 解决建议</div>
                    <div style="font-size: 11px; color: #8a6d3b; line-height: 1.5;">
                      1. 更换网络节点后重试<br>
                      2. 更换魔法/代理后重试
                    </div>
                  </div>
                </div>
              `;
            }
          }
        });
      } else {
        // QRCode库未加载成功
        showToast('二维码库加载失败，请更换网络节点后重试', 'error');
        const qrContainer = canvas ? canvas.parentElement : null;
        if (qrContainer) {
          qrContainer.innerHTML = `
            <div style="padding: 20px; text-align: center; min-height: 200px; display: flex; flex-direction: column; justify-content: center; align-items: center;">
              <div style="margin-bottom: 12px; color: #ef4444; font-size: 14px; font-weight: 600;">加载失败</div>
              <div style="padding: 10px; background: rgba(255, 149, 0, 0.1); border-radius: 8px; border: 1px dashed #ff9500;">
                <div style="font-size: 12px; color: #f59e0b; font-weight: 600; margin-bottom: 4px;">💡 解决建议</div>
                <div style="font-size: 11px; color: #8a6d3b; line-height: 1.5;">
                  1. 更换网络节点后重试<br>
                  2. 更换魔法/代理后重试
                </div>
              </div>
            </div>
          `;
        }
        return;
      }

      // 进入第二步
      showPaymentStep(2);

      // 开始轮询
      startPaymentPolling();
    } else {
      // 订单创建失败，显示详细提示
      const errorMsg = result.message || result.error || '未知错误';
      showToast(`创建订单失败，请更换网络节点后重试`, 'error');
      showCustomAlert(
        `创建订单失败：${errorMsg}\n\n💡 解决建议：\n1. 请尝试更换网络节点\n2. 更换魔法/代理后重试\n3. 检查网络连接是否正常`,
        'warning',
        '知道了'
      );
    }
  } catch (error) {
    console.error('发起支付失败:', error);
    showToast(`网络连接失败，请更换节点或魔法后重试`, 'error');
    showCustomAlert(
      `网络连接失败：${error.message || '无法连接到支付服务器'}\n\n🔧 请尝试以下解决方案：\n1. 更换网络节点后重试\n2. 尝试更换魔法/代理\n3. 确认网络是否可以正常访问外网\n4. 稍后再试`,
      'error',
      '知道了'
    );
  }
}

// 开始轮询支付状态
function startPaymentPolling() {
  stopPaymentPolling();
  paymentPollTimer = setInterval(() => checkPaymentStatus(false), 3000);
}

// 停止轮询
function stopPaymentPolling() {
  if (paymentPollTimer) {
    clearInterval(paymentPollTimer);
    paymentPollTimer = null;
  }
}

// 检查支付状态
async function checkPaymentStatus(isManual) {
  if (!currentOrderId) return;

  try {
    const result = await window.ipcRenderer.invoke('check-payment-status', currentOrderId);

    if (result.success) {
      const { status, key_code } = result.data;

      if (status === 'paid' || status === 'success' || status === 'SUCCESS' || key_code) {
        stopPaymentPolling();
        document.getElementById('payment-key-result').textContent = key_code;
        showPaymentStep(3);
        showToast('支付成功！', 'success');

        // ========== 万法识号 v2.7 自动入库（购买完账号后无需用户手动复制粘贴） ==========
        // key_code 可能是单账号 / 多账号 / token / 微信发货消息原文等任意格式，
        // 复用 importOpusCdkeysToAccountManager helper 完成识别 + add-account + auto-login-and-refresh。
        // helper 内部已用万法识号优先识别，不识别时回退到 5 类型分支兜底。
        if (key_code && typeof importOpusCdkeysToAccountManager === 'function') {
          autoImportPurchasedKeyCode(key_code).catch(err => {
            console.error('[左下角购买·自动入库] 调用失败:', err);
          });
        }
      } else if (isManual) {
        showToast('尚未检测到支付成功，请稍候再试', 'warning');
      }
    } else if (isManual) {
      showToast(`查询失败: ${result.message}`, 'error');
    }
  } catch (error) {
    console.error('检查支付状态失败:', error);
    if (isManual) {
      showToast(`查询失败: ${error.message}`, 'error');
    }
  }
}

/**
 * 左下角购买账号 → 支付成功后自动入库
 * 用万法识号 v2.7 解析 key_code（支持多账号/token/微信发货原文等任意格式）
 * 调 importOpusCdkeysToAccountManager helper 完成 add-account + auto-login-and-refresh
 *
 * UI 反馈：
 *   - ✓ 全成功：toast 显示新增/更新数量
 *   - ⚠ 部分成功：toast 警告失败数
 *   - ✗ 全失败：toast 错误，保留密钥让用户手动复制
 *   - 非账号格式（激活码等）：仅记录，不报错
 *
 * @param {string} keyCode 服务端返回的账号密钥文本
 */
async function autoImportPurchasedKeyCode(keyCode) {
  if (!keyCode || typeof keyCode !== 'string') return;
  console.log('[左下角购买·自动入库] 开始识别并入库, keyCode 长度:', keyCode.length);

  // 给用户一个"正在自动入库"的中间反馈（购买后等待几秒比较常见）
  if (typeof showToast === 'function') {
    showToast('正在自动入库账号...', 'info');
  }

  try {
    // helper 内部会优先调万法识号，识别成功则扁平化展开为多账号/多 token 逐个入库
    const result = await importOpusCdkeysToAccountManager([keyCode], '购买账号');
    const ok = (result.successCount || 0) + (result.updatedCount || 0);
    const fail = result.failCount || 0;
    const nonAcc = result.nonAccountCount || 0;
    console.log('[左下角购买·自动入库] 完成:', result);

    // 反馈 toast
    if (ok > 0 && fail === 0) {
      const parts = [];
      if (result.successCount > 0) parts.push(`${result.successCount} 新增`);
      if (result.updatedCount > 0) parts.push(`${result.updatedCount} 更新`);
      showToast(`✓ 已自动入库 ${ok} 个账号（${parts.join('、')}）`, 'success');
    } else if (ok > 0 && fail > 0) {
      showToast(`⚠ 入库 ${ok} 个，失败 ${fail} 个，可在右上角复制密钥手动处理`, 'warning');
    } else if (ok === 0 && fail > 0) {
      showToast(`✗ 自动入库失败 ${fail} 个，请点击"复制密钥"手动处理`, 'error');
    } else if (ok === 0 && nonAcc > 0) {
      // 非账号格式（激活码/链接/其他卡密）：不报错，提示用户邮件查收
      showToast(`收到 ${nonAcc} 个卡密，非账号类，请查看密钥或邮箱`, 'info');
    }

    // 触发账号列表刷新（importOpusCdkeysToAccountManager 内部已刷新一次，这里二次保险）
    if (ok > 0 && typeof AccountManager !== 'undefined' && AccountManager.loadAccounts) {
      try { await AccountManager.loadAccounts(); } catch (_) {}
    }
  } catch (err) {
    console.error('[左下角购买·自动入库] 异常:', err);
    showToast(`自动入库异常: ${err.message || '未知错误'}，请点击"复制密钥"手动处理`, 'error');
  }
}

// 关闭支付弹窗
function closePaymentModal() {
  const paymentModal = document.getElementById('payment-modal');
  if (paymentModal) {
    paymentModal.classList.remove('show');
  }
  stopPaymentPolling();
  currentOrderId = null;
}

// 打开支付弹窗
function openPaymentModal() {
  const paymentModal = document.getElementById('payment-modal');
  if (paymentModal) {
    paymentModal.classList.add('show');
    showPaymentStep(1);
    // 每次打开时加载最新商品信息和购买提示
    loadPaymentProducts();
    loadPurchaseNotice();
  }
}

// 绑定支付功能事件（DOM加载后）
idle(() => {
  // 购买账号按钮
  const buyCardBtn = document.getElementById('buy-card-btn');
  if (buyCardBtn) {
    buyCardBtn.addEventListener('click', openPaymentModal);
    console.log('已绑定购买账号按钮事件');
  }

  // 关闭弹窗按钮
  const paymentModalClose = document.getElementById('payment-modal-close');
  if (paymentModalClose) {
    paymentModalClose.addEventListener('click', closePaymentModal);
  }

  // 退出按钮
  const paymentCancelBtn = document.getElementById('payment-cancel-btn');
  if (paymentCancelBtn) {
    paymentCancelBtn.addEventListener('click', closePaymentModal);
  }

  // 返回选择按钮
  const paymentBackBtn = document.getElementById('payment-back-btn');
  if (paymentBackBtn) {
    paymentBackBtn.addEventListener('click', () => {
      showPaymentStep(1);
      stopPaymentPolling();
    });
  }

  // 我已支付按钮
  const paymentPaidBtn = document.getElementById('payment-paid-btn');
  if (paymentPaidBtn) {
    paymentPaidBtn.addEventListener('click', async () => {
      if (!currentOrderId) return;

      paymentPaidBtn.disabled = true;
      paymentPaidBtn.textContent = '查询中...';

      await checkPaymentStatus(true);

      paymentPaidBtn.disabled = false;
      paymentPaidBtn.textContent = '我已支付';
    });
  }

  // 复制密钥按钮
  const copyKeyBtn = document.getElementById('copy-key-btn');
  if (copyKeyBtn) {
    copyKeyBtn.addEventListener('click', () => {
      const key = document.getElementById('payment-key-result').textContent;
      if (key) {
        navigator.clipboard.writeText(key).then(() => {
          showToast('账号获取密钥已复制', 'success');
        }).catch(() => {
          showToast('复制失败', 'error');
        });
      }
    });
  }
});

// ==================== 问题反馈功能 ====================

/**
 * 显示问题反馈弹窗
 * 提示用户可以提交bug、功能建议，并可留下联系方式
 */
function showFeedbackModal() {
  // 创建弹窗HTML
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay active';
  overlay.id = 'feedback-modal-overlay';

  const dialog = document.createElement('div');
  dialog.className = 'modal-dialog modern-modal';
  dialog.style.maxWidth = '420px';
  dialog.style.maxHeight = '80vh';
  dialog.style.display = 'flex';
  dialog.style.flexDirection = 'column';

  dialog.innerHTML = `
    <div class="modern-modal-header" style="flex-shrink: 0;">
      <div class="modal-title-row">
        <i data-lucide="message-circle" style="width: 20px; height: 20px; color: #8DA399;"></i>
        <h3 class="modal-title" style="font-size: 15px;">问题反馈</h3>
      </div>
      <button class="modal-close-btn" id="feedback-close-btn">
        <i data-lucide="x" style="width: 18px; height: 18px;"></i>
      </button>
    </div>
    <div class="modern-modal-body" style="padding: 16px; overflow-y: auto; flex: 1;">
      <!-- 提示信息 -->
      <div style="background: linear-gradient(135deg, rgba(141, 163, 153, 0.12) 0%, rgba(122, 156, 165, 0.1) 100%); border-radius: 10px; padding: 16px; margin-bottom: 18px; border: 1px solid rgba(141, 163, 153, 0.25); box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.5);">
        <p style="margin: 0; font-size: 13px; line-height: 1.6; color: #475569;">
          💡 <strong>你的声音非常重要！</strong> 遇到<strong style="color: #e74c3c;">Bug</strong>或有<strong style="color: #3498db;">功能建议</strong>请留言，也欢迎留下联系方式进行交流 🐕
        </p>
        <div style="margin-top: 10px; padding-top: 10px; border-top: 1px dashed rgba(141, 163, 153, 0.3);">
          <div style="font-size: 12px; color: #1d1d1f; font-weight: 600; margin-bottom: 6px;">
            如果您需要获得即时的反馈，请直接在以下联系方式留言，您最晚会在24小时内得到回复：
          </div>
          <div style="display: flex; gap: 15px; margin-top: 4px;">
            <div style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: #475569;">
              <span style="background: #3b82f6; color: white; padding: 1px 5px; border-radius: 4px; font-weight: bold; font-size: 10px;">QQ</span>
              <span style="font-family: monospace; font-weight: 600;">169 106 354</span>
            </div>
            <div style="display: flex; align-items: center; gap: 6px; font-size: 12px; color: #475569;">
              <span style="background: #10b981; color: white; padding: 1px 5px; border-radius: 4px; font-weight: bold; font-size: 10px;">微信</span>
              <span style="font-family: monospace; font-weight: 600;">US666377</span>
            </div>
          </div>
        </div>
      </div>

      <!-- 反馈类型选择 -->
      <div style="margin-bottom: 12px;">
        <label style="display: block; font-size: 12px; font-weight: 600; color: #1d1d1f; margin-bottom: 6px;">反馈类型</label>
        <div style="display: flex; gap: 8px;">
          <label style="flex: 1; display: flex; align-items: center; justify-content: center; gap: 4px; cursor: pointer; padding: 8px 6px; border-radius: 6px; border: 2px solid #e74c3c; background: rgba(231, 76, 60, 0.1); transition: all 0.3s ease;" id="feedback-type-bug-label">
            <input type="radio" name="feedbackType" value="bug" checked style="display: none;">
            <i data-lucide="bug" style="width: 12px; height: 12px; color: #e74c3c;"></i>
            <span style="font-size: 11px; color: #e74c3c; font-weight: 500;">Bug</span>
          </label>
          <label style="flex: 1; display: flex; align-items: center; justify-content: center; gap: 4px; cursor: pointer; padding: 8px 6px; border-radius: 6px; border: 2px solid var(--glass-border, rgba(255, 255, 255, 0.5)); background: transparent; transition: all 0.3s ease;" id="feedback-type-suggestion-label">
            <input type="radio" name="feedbackType" value="suggestion" style="display: none;">
            <i data-lucide="lightbulb" style="width: 12px; height: 12px; color: #86868b;"></i>
            <span style="font-size: 11px; color: #86868b; font-weight: 500;">建议</span>
          </label>
          <label style="flex: 1; display: flex; align-items: center; justify-content: center; gap: 4px; cursor: pointer; padding: 8px 6px; border-radius: 6px; border: 2px solid var(--glass-border, rgba(255, 255, 255, 0.5)); background: transparent; transition: all 0.3s ease;" id="feedback-type-other-label">
            <input type="radio" name="feedbackType" value="other" style="display: none;">
            <i data-lucide="message-square" style="width: 12px; height: 12px; color: #86868b;"></i>
            <span style="font-size: 11px; color: #86868b; font-weight: 500;">其他</span>
          </label>
        </div>
      </div>

      <!-- 联系方式 -->
      <div style="margin-bottom: 12px;">
        <label style="display: block; font-size: 12px; font-weight: 600; color: #1d1d1f; margin-bottom: 4px;">联系方式 <span style="color: #86868b; font-weight: 400; font-size: 11px;">(可选)</span></label>
        <input type="text" id="feedback-contact" placeholder="微信 / QQ / 邮箱" style="width: 100%; padding: 8px 12px; border: 1px solid var(--border-color, #e5e5ea); border-radius: 6px; font-size: 12px; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); box-sizing: border-box;">
      </div>

      <!-- 反馈内容 -->
      <div style="margin-bottom: 8px;">
        <label style="display: block; font-size: 12px; font-weight: 600; color: #1d1d1f; margin-bottom: 4px;">反馈内容 <span style="color: #e74c3c;">*</span></label>
        <textarea id="feedback-content" placeholder="请描述你遇到的问题或建议..." style="width: 100%; height: 80px; padding: 10px 12px; border: 1px solid var(--border-color, #e5e5ea); border-radius: 6px; font-size: 12px; resize: none; background: var(--glass-bg, rgba(255, 255, 255, 0.65)); box-sizing: border-box; line-height: 1.5;"></textarea>
        <div style="display: flex; justify-content: flex-end; margin-top: 2px;">
          <span id="feedback-char-count" style="font-size: 10px; color: #86868b;">0 / 2000</span>
        </div>
      </div>
    </div>
    <div class="modern-modal-footer" style="display: flex; justify-content: flex-end; gap: 10px; padding: 12px 16px; flex-shrink: 0;">
      <button class="btn btn-secondary" id="feedback-cancel-btn" style="padding: 8px 16px; font-size: 12px;">
        取消
      </button>
      <button class="btn btn-primary" id="feedback-submit-btn" style="padding: 8px 16px; font-size: 12px; background: linear-gradient(135deg, #8DA399 0%, #7A9CA5 100%);">
        <i data-lucide="send" style="width: 12px; height: 12px;"></i>
        提交反馈
      </button>
    </div>
  `;

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  // 初始化图标
  if (window.lucide) {
    lucide.createIcons();
  }

  // 绑定事件
  const closeBtn = document.getElementById('feedback-close-btn');
  const cancelBtn = document.getElementById('feedback-cancel-btn');
  const submitBtn = document.getElementById('feedback-submit-btn');
  const contentTextarea = document.getElementById('feedback-content');
  const charCountEl = document.getElementById('feedback-char-count');

  // 关闭弹窗
  const closeFeedbackModal = () => {
    overlay.remove();
  };

  if (closeBtn) closeBtn.onclick = closeFeedbackModal;
  if (cancelBtn) cancelBtn.onclick = closeFeedbackModal;

  // 点击遮罩关闭（mousedown+click 双重检测，防止拖选文字时误关闭）
  bindSafeOverlayClose(overlay, () => closeFeedbackModal());

  // 字数统计
  if (contentTextarea && charCountEl) {
    contentTextarea.addEventListener('input', () => {
      const len = contentTextarea.value.length;
      charCountEl.textContent = `${len} / 2000`;
      if (len > 2000) {
        charCountEl.style.color = '#e74c3c';
      } else {
        charCountEl.style.color = '#86868b';
      }
    });
  }

  // 反馈类型切换样式
  const bugLabel = document.getElementById('feedback-type-bug-label');
  const suggestionLabel = document.getElementById('feedback-type-suggestion-label');
  const otherLabel = document.getElementById('feedback-type-other-label');
  const typeLabels = [bugLabel, suggestionLabel, otherLabel];
  const typeColors = { bug: '#e74c3c', suggestion: '#3498db', other: '#8DA399' };
  const typeIcons = { bug: 'bug', suggestion: 'lightbulb', other: 'message-square' };

  typeLabels.forEach(label => {
    if (label) {
      label.onclick = () => {
        const radio = label.querySelector('input[type="radio"]');
        if (radio) {
          radio.checked = true;
          const value = radio.value;
          const color = typeColors[value];
          // 更新所有label的样式
          typeLabels.forEach(l => {
            if (l) {
              const lRadio = l.querySelector('input[type="radio"]');
              const lValue = lRadio ? lRadio.value : '';
              const lColor = typeColors[lValue] || '#86868b';
              const icon = l.querySelector('i');
              const span = l.querySelector('span');
              if (l === label) {
                l.style.borderColor = color;
                l.style.background = `${color}15`;
                if (icon) icon.style.color = color;
                if (span) span.style.color = color;
              } else {
                l.style.borderColor = 'var(--glass-border, rgba(255, 255, 255, 0.5))';
                l.style.background = 'transparent';
                if (icon) icon.style.color = '#86868b';
                if (span) span.style.color = '#86868b';
              }
            }
          });
        }
      };
    }
  });

  // 提交反馈
  if (submitBtn) {
    submitBtn.onclick = () => submitFeedback(closeFeedbackModal);
  }
}

/**
 * 提交反馈到服务器
 * @param {Function} closeModal - 关闭弹窗的回调函数
 */
async function submitFeedback(closeModal) {
  const contentEl = document.getElementById('feedback-content');
  const contactEl = document.getElementById('feedback-contact');
  const submitBtn = document.getElementById('feedback-submit-btn');

  // 获取反馈类型
  const typeRadios = document.querySelectorAll('input[name="feedbackType"]');
  let feedbackType = 'other';
  typeRadios.forEach(radio => {
    if (radio.checked) {
      feedbackType = radio.value;
    }
  });

  const content = contentEl ? contentEl.value.trim() : '';
  const contact = contactEl ? contactEl.value.trim() : '';

  // 验证必填字段
  if (!content) {
    showCustomAlert('请输入反馈内容', 'warning');
    return;
  }

  if (content.length > 2000) {
    showCustomAlert('反馈内容不能超过2000字', 'warning');
    return;
  }

  // 禁用提交按钮
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<i data-lucide="loader" style="width: 14px; height: 14px; animation: spin 1s linear infinite;"></i> 提交中...';
    if (window.lucide) lucide.createIcons();
  }

  try {
    // 获取当前软件版本
    let clientVersion = '';
    try {
      const versionEl = document.getElementById('app-version-text');
      if (versionEl) {
        clientVersion = versionEl.textContent.replace('v', '').trim();
      }
    } catch (e) {
      console.warn('获取版本号失败:', e);
    }

    // 调用后端API提交反馈 (使用统一的API地址，支持自动回退)
    const FEEDBACK_API_URL = 'https://api.wffree.icu/api/client/feedback';
    const FEEDBACK_FALLBACK_API_URL = 'https://api1.wffree.icu/api/client/feedback';

    // 尝试主 API，失败后自动回退到备用 API
    let response;
    try {
      response = await window.axios.post(FEEDBACK_API_URL, {
        content: content,
        contact: contact || undefined,
        feedback_type: feedbackType,
        client_version: clientVersion || undefined
      }, {
        timeout: 10000,
        headers: {
          'Content-Type': 'application/json'
        }
      });
    } catch (primaryError) {
      // 主 API 失败，尝试备用 API
      console.log('[Feedback] 主 API 失败，切换到备用 API: ' + FEEDBACK_FALLBACK_API_URL);
      response = await window.axios.post(FEEDBACK_FALLBACK_API_URL, {
        content: content,
        contact: contact || undefined,
        feedback_type: feedbackType,
        client_version: clientVersion || undefined
      }, {
        timeout: 10000,
        headers: {
          'Content-Type': 'application/json'
        }
      });
    }

    if (response.data && response.data.success) {
      showCustomAlert('反馈提交成功，感谢您的反馈！我们会认真查看并处理。', 'success');
      // 搭便车：反馈接口成功，尝试上传积压的错误日志
      if (typeof uploadPendingErrorLogs === 'function') {
        uploadPendingErrorLogs();
      }
      if (closeModal) closeModal();
    } else {
      throw new Error(response.data?.message || '提交失败');
    }
  } catch (error) {
    console.error('提交反馈失败:', error);
    let errorMsg = '提交失败，请稍后重试';
    if (error.response?.data?.detail) {
      errorMsg = error.response.data.detail;
    } else if (error.message) {
      errorMsg = error.message;
    }
    showCustomAlert(errorMsg, 'error');
  } finally {
    // 恢复提交按钮
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.innerHTML = '<i data-lucide="send" style="width: 14px; height: 14px;"></i> 提交反馈';
      if (window.lucide) lucide.createIcons();
    }
  }
}

