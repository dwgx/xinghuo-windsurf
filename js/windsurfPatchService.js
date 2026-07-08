// windsurfPatchService.js - Windsurf 补丁注入服务
// 用于在 Windsurf 扩展文件中注入自定义函数，实现无感换号

const fs = require('fs');
const path = require('path');
const vm = require('vm');

// 操作日志（参考 chaogei 项目的 OperationLog 系统）
let OperationLogger, OperationType;
try {
  const loggerModule = require('./operationLogger');
  OperationLogger = loggerModule.OperationLogger;
  OperationType = loggerModule.OperationType;
} catch (e) {
  // 日志模块可选
}

/**
 * Windsurf 补丁服务
 * 参考 WindsurfSwitch-main 的实现，适配 Electron 环境
 */
class WindsurfPatchService {
  // 检测关键字 - 用于验证补丁是否已应用
  static PATCH_KEYWORD_1 = "windsurf.provideAuthTokenToAuthProviderWithShit";
  static PATCH_KEYWORD_2 = "handleAuthTokenWithShit";

  // ========== 切号补丁版本水印（学 wf-swap 1.2.8 / 对齐插件 WindsurfSwitch-main）==========
  // 任何对 NEW_HANDLE_AUTH_TOKEN_WITH_SHIT / generatePatchCode / NEW_COMMAND_REGISTRATION
  // 的破坏性变更必须 bump 此版本号，同时把旧 marker 加入 SHIT_LEGACY_VERSION_MARKERS。
  // 与插件保持一致的版本号便于互相识别对方打的补丁。
  static SHIT_PATCH_VERSION = 'v8500';
  static SHIT_VERSION_MARKER = '/*xh-shit-v8500*/';
  static SHIT_LEGACY_VERSION_MARKERS = ['/*xh-shit-v8430*/'];

  // ========== v8500 静态兜底方法体（不依赖任何 minified 模块变量名）==========
  // 当 extractVariableNames 因 Windsurf 版本升级找不到 lsClientModule/sessionsKeyModule 时，
  // 使用此静态方法体。原理：直接用 AuthProvider 实例属性写入 secretStorage，
  // 让 Windsurf 内核自行处理 LanguageServer restart。
  // 对齐插件端 WindsurfSwitch-main/src/services/windsurfPatchService.ts SHIT_STATIC_HANDLE_BODY
  static SHIT_STATIC_HANDLE_BODY_V2 = 'async handleAuthTokenWithShit(A){' +
    'const{apiKey:t,name:i,apiServerUrl:n}=A;' +
    'if(!t||!i)throw new Error("Auth login failure: empty api_key/name");' +
    'const r=this.authProvider.onDidChangeSessions(()=>{r.dispose()});' +
    'await this.secretStorage.store("codeium-user",JSON.stringify({api_key:t,name:i}));' +
    'if(n){await this.secretStorage.store("codeium-api-server-url",n)}' +
    'this._onDidChangeSessionsEmitter.fire({added:[],removed:[],changed:[]});' +
    'return{apiKey:t,name:i}' +
    '}';

  // v8500 静态兜底命令注册（完整 A.subscriptions.push 包装，插入在原始命令注册后）
  static SHIT_STATIC_COMMAND_REGISTRATION_V2 = '/*xh-shit-v8500*/A.subscriptions.push(s.commands.registerCommand("windsurf.provideAuthTokenToAuthProviderWithShit",async A=>{' +
    'try{return{session:await e.handleAuthTokenWithShit(A),error:void 0}}' +
    'catch(A){return A instanceof a.WindsurfError?{error:A.errorMetadata}:' +
    '{error:C.WindsurfExtensionMetadata.getInstance().errorCodes.GENERIC_ERROR}}}))';

  // 原始的 handleAuthToken 函数（从实际文件中提取）
  // 实际版本：使用 E.registerUser, n.v4, o.isString, r.LanguageServerClient, 变量名 g 作为 name
  static ORIGINAL_HANDLE_AUTH_TOKEN = 'async handleAuthToken(A){const e=await(0,E.registerUser)(A),{apiKey:t,name:g}=e,i=(0,B.getApiServerUrl)(e.apiServerUrl);if(!t)throw new s.AuthMalformedLanguageServerResponseError("Auth login failure: empty api_key");if(!g)throw new s.AuthMalformedLanguageServerResponseError("Auth login failure: empty name");const I={id:(0,n.v4)(),accessToken:t,account:{label:g,id:g},scopes:[]};return await this.context.secrets.store(u.sessionsSecretKey,JSON.stringify([I])),await this.context.globalState.update("apiServerUrl",i),(0,o.isString)(i)&&!(0,o.isEmpty)(i)&&i!==r.LanguageServerClient.getInstance().apiServerUrl&&await r.LanguageServerClient.getInstance().restart(i),this._sessionChangeEmitter.fire({added:[I],removed:[],changed:[]}),I}';

  // 新的 handleAuthTokenWithShit 函数（参考 demo3）
  static NEW_HANDLE_AUTH_TOKEN_WITH_SHIT = 'async handleAuthTokenWithShit(A){const{apiKey:t,name:i}=A,o=(0,B.getApiServerUrl)(A.apiServerUrl);if(!t)throw new s.AuthMalformedLanguageServerResponseError("Auth login failure: empty api_key");if(!i)throw new s.AuthMalformedLanguageServerResponseError("Auth login failure: empty name");const r={id:(0,g.v4)(),accessToken:t,account:{label:i,id:i},scopes:[]};return await this.context.secrets.store(u.sessionsSecretKey,JSON.stringify([r])),await this.context.globalState.update("apiServerUrl",o),(0,n.isString)(o)&&!(0,n.isEmpty)(o)&&o!==I.LanguageServerClient.getInstance().apiServerUrl&&await I.LanguageServerClient.getInstance().restart(o),this._sessionChangeEmitter.fire({added:[r],removed:[],changed:[]}),r}';

  // 原始的命令注册（从实际文件中提取）
  // 实际版本：使用 G() 作为 CANCEL_LOGIN, 使用不同的 LOGIN_WITH_REDIRECT 实现
  // 注意：实际文件中前面有 A. 前缀
  static ORIGINAL_COMMAND_REGISTRATION = "A.subscriptions.push(s.commands.registerCommand(t.PROVIDE_AUTH_TOKEN_TO_AUTH_PROVIDER,async A=>{try{return{session:await e.handleAuthToken(A),error:void 0}}catch(A){return A instanceof a.WindsurfError?{error:A.errorMetadata}:{error:C.WindsurfExtensionMetadata.getInstance().errorCodes.GENERIC_ERROR}}}),s.commands.registerCommand(t.LOGIN_WITH_REDIRECT,async(A,e)=>{(N||S)&&await G(),N=void 0;const t=(0,m.getAuthSession)({promptLoginIfNone:!0,shouldRegisterNewUser:A,fromOnboarding:e}).catch(A=>{if(!k(A))throw(0,u.sentryCaptureException)(A),console.error(\"Error during login with redirect:\",A),A});N=t;try{return await t}finally{N===t&&(N=void 0)}}),s.commands.registerCommand(t.LOGIN_WITH_AUTH_TOKEN,()=>{e.provideAuthToken()}),s.commands.registerCommand(t.CANCEL_LOGIN,()=>G()),s.commands.registerCommand(t.LOGOUT,async()=>{const A=w.WindsurfAuthProvider.getInstance(),e=await A.getSessions();e.length>0&&await A.removeSession(e[0].id)}))";

  // 新的命令注册（参考 demo3）
  // 头部带 SHIT_VERSION_MARKER 注释（学 wf-swap 风格 /*WS_URI_PATCH_V1*/，便于以后自动检测旧补丁）
  static NEW_COMMAND_REGISTRATION = '/*xh-shit-v8430*/A.subscriptions.push(s.commands.registerCommand("windsurf.provideAuthTokenToAuthProviderWithShit",async A=>{try{return{session:await e.handleAuthTokenWithShit(A),error:void 0}}catch(A){return A instanceof a.WindsurfError?{error:A.errorMetadata}:{error:C.WindsurfExtensionMetadata.getInstance().errorCodes.GENERIC_ERROR}}}))';

  // 备份文件后缀
  static BACKUP_SUFFIX = '.backup';

  // 外部注入的 exe 路径缓存（由 WindsurfPathDetector 设置）
  static _cachedExePath = null;

  // 本会话内用户取消过系统提权后的节流标记，避免连续切号反复弹密码框
  static _elevationDeclined = false;

  /**
   * 从原始 handleAuthToken 函数中提取变量名
   * 返回一个对象包含所有需要的变量名映射
   */
  static extractVariableNames(functionText) {
    console.log('[WindsurfPatchService] 开始从原始函数提取变量名...');

    const variableNames = {
      uuidModule: null,        // 如 n.v4()
      stringModule: null,      // 如 o.isString(), o.isEmpty()
      lsClientModule: null,    // 如 r.LanguageServerClient
      getApiServerUrlModule: null, // 如 B.getApiServerUrl
      errorClass: null,        // 如 s.AuthMalformedLanguageServerResponseError
      sessionsKeyModule: null  // 如 u.sessionsSecretKey
    };

    try {
      // 提取 UUID 模块变量名 (匹配 X.v4() 格式)
      const uuidMatch = functionText.match(/\(0,(\w+)\.v4\)\(\)/);
      if (uuidMatch) {
        variableNames.uuidModule = uuidMatch[1];
        console.log(`[补丁] 提取 UUID 模块: ${variableNames.uuidModule}`);
      }

      // 提取字符串检查模块变量名 (匹配 X.isString 格式)
      const stringMatch = functionText.match(/\(0,(\w+)\.isString\)/);
      if (stringMatch) {
        variableNames.stringModule = stringMatch[1];
        console.log(`[补丁] 提取字符串模块: ${variableNames.stringModule}`);
      }

      // 提取 LanguageServerClient 模块变量名 (匹配 X.LanguageServerClient)
      const lsClientMatch = functionText.match(/(\w+)\.LanguageServerClient\.getInstance\(\)/);
      if (lsClientMatch) {
        variableNames.lsClientModule = lsClientMatch[1];
        console.log(`[补丁] 提取 LSClient 模块: ${variableNames.lsClientModule}`);
      }

      // 提取 getApiServerUrl 模块变量名 (匹配 X.getApiServerUrl)
      const apiServerMatch = functionText.match(/\(0,(\w+)\.getApiServerUrl\)/);
      if (apiServerMatch) {
        variableNames.getApiServerUrlModule = apiServerMatch[1];
        console.log(`[补丁] 提取 ApiServerUrl 模块: ${variableNames.getApiServerUrlModule}`);
      }

      // 提取错误类模块变量名 (匹配 X.AuthMalformedLanguageServerResponseError)
      const errorMatch = functionText.match(/(\w+)\.AuthMalformedLanguageServerResponseError/);
      if (errorMatch) {
        variableNames.errorClass = errorMatch[1];
        console.log(`[补丁] 提取错误类模块: ${variableNames.errorClass}`);
      }

      // 提取 sessionsSecretKey 模块变量名 (匹配 X.sessionsSecretKey)
      const sessionsKeyMatch = functionText.match(/(\w+)\.sessionsSecretKey/);
      if (sessionsKeyMatch) {
        variableNames.sessionsKeyModule = sessionsKeyMatch[1];
        console.log(`[补丁] 提取 sessionsKey 模块: ${variableNames.sessionsKeyModule}`);
      }

      // 验证是否提取了所有必需的变量名
      const requiredVars = ['uuidModule', 'stringModule', 'lsClientModule', 'getApiServerUrlModule', 'errorClass', 'sessionsKeyModule'];
      const missingVars = requiredVars.filter(v => !variableNames[v]);

      if (missingVars.length > 0) {
        console.warn(`[补丁] 警告: 以下变量名未能提取: ${missingVars.join(', ')}`);
        return { success: false, error: `未能提取变量名: ${missingVars.join(', ')}`, variableNames };
      }

      console.log('[补丁] ✅ 所有变量名提取成功');
      return { success: true, variableNames };

    } catch (error) {
      console.error('[补丁] 变量名提取失败:', error);
      return { success: false, error: error.message, variableNames };
    }
  }

  /**
   * 使用提取的变量名动态生成补丁代码
   * 注意：局部变量名必须使用不会与模块变量名冲突的名称
   */
  static generatePatchCode(variableNames) {
    console.log('[WindsurfPatchService] 使用动态变量名生成补丁代码...');

    const { uuidModule, stringModule, lsClientModule, getApiServerUrlModule, errorClass, sessionsKeyModule } = variableNames;

    // 打印提取的变量名用于调试
    console.log(`[补丁] 变量名映射:`);
    console.log(`  UUID 模块: ${uuidModule}`);
    console.log(`  字符串模块: ${stringModule}`);
    console.log(`  LSClient 模块: ${lsClientModule}`);
    console.log(`  ApiServerUrl 模块: ${getApiServerUrlModule}`);
    console.log(`  错误类模块: ${errorClass}`);
    console.log(`  SessionsKey 模块: ${sessionsKeyModule}`);

    // 生成 handleAuthTokenWithShit 函数
    // 重要：使用不会与模块变量名冲突的局部变量名
    // 使用 _apiKey, _name, _apiUrl, _session 等带下划线前缀的变量名
    const handleAuthTokenWithShit = `async handleAuthTokenWithShit(A){const{apiKey:_apiKey,name:_name}=A,_apiUrl=(0,${getApiServerUrlModule}.getApiServerUrl)(A.apiServerUrl);if(!_apiKey)throw new ${errorClass}.AuthMalformedLanguageServerResponseError("Auth login failure: empty api_key");if(!_name)throw new ${errorClass}.AuthMalformedLanguageServerResponseError("Auth login failure: empty name");const _session={id:(0,${uuidModule}.v4)(),accessToken:_apiKey,account:{label:_name,id:_name},scopes:[]};return await this.context.secrets.store(${sessionsKeyModule}.sessionsSecretKey,JSON.stringify([_session])),await this.context.globalState.update("apiServerUrl",_apiUrl),(0,${stringModule}.isString)(_apiUrl)&&!(0,${stringModule}.isEmpty)(_apiUrl)&&_apiUrl!==${lsClientModule}.LanguageServerClient.getInstance().apiServerUrl&&await ${lsClientModule}.LanguageServerClient.getInstance().restart(_apiUrl),this._sessionChangeEmitter.fire({added:[_session],removed:[],changed:[]}),_session}`;

    // 生成命令注册代码 (这个不依赖动态变量名，保持原样)
    // 头部带 SHIT_VERSION_MARKER 注释（学 wf-swap 风格 /*WS_URI_PATCH_V1*/，便于以后自动检测旧补丁）
    const commandRegistration = `${this.SHIT_VERSION_MARKER}A.subscriptions.push(s.commands.registerCommand("windsurf.provideAuthTokenToAuthProviderWithShit",async A=>{try{return{session:await e.handleAuthTokenWithShit(A),error:void 0}}catch(A){return A instanceof a.WindsurfError?{error:A.errorMetadata}:{error:C.WindsurfExtensionMetadata.getInstance().errorCodes.GENERIC_ERROR}}}))`;

    console.log('[补丁] ✅ 补丁代码生成完成');
    console.log(`[补丁] handleAuthTokenWithShit 长度: ${handleAuthTokenWithShit.length} 字符`);

    return {
      handleAuthTokenWithShit,
      commandRegistration
    };
  }

  /**
   * 获取备份文件路径
   */
  static getBackupPath() {
    const extensionPath = this.getExtensionPath();
    if (!extensionPath) return null;
    return extensionPath + this.BACKUP_SUFFIX;
  }

  /**
   * 创建备份（时间戳命名 + 轮转，参考 patch_commands.rs）
   * 最多保留 3 份备份，超出自动删除最旧的
   */
  static createBackup() {
    const extensionPath = this.getExtensionPath();
    if (!extensionPath) {
      console.error('[补丁] 无法获取扩展路径，备份失败');
      return { success: false, error: '无法获取扩展路径' };
    }

    const parentDir = path.dirname(extensionPath);
    const MAX_BACKUPS = 3;

    try {
      // 如果当前文件已经是打过补丁的（包含特征字符串），跳过备份
      // 避免备份出包含补丁代码的无用文件（参考 patch_commands.rs 的 dry-run 判定）
      const currentContent = fs.readFileSync(extensionPath, 'utf-8');
      const authCheck = this.validateWindsurfAuthSurface(currentContent);
      const isPatched = !authCheck.ok || this.getKnownPatchMarkers(currentContent).length > 0;
      if (isPatched) {
        console.log('[补丁] 当前文件已含补丁或认证入口异常，跳过备份（避免备份含补丁/坏文件）');
        // 找到最新的已有备份路径返回
        const latestBackup = this._findLatestBackup(parentDir);
        return { success: true, backupPath: latestBackup || extensionPath + this.BACKUP_SUFFIX, skipped: true };
      }

      // 轮转：删除超额的旧备份
      const existingBackups = this._getBackupFiles(parentDir);
      while (existingBackups.length >= MAX_BACKUPS) {
        const oldest = existingBackups.shift(); // 最旧的在前
        try {
          fs.unlinkSync(oldest);
          console.log(`[补丁] 删除旧备份: ${path.basename(oldest)}`);
        } catch (e) {
          console.warn(`[补丁] 删除旧备份失败: ${e.message}`);
        }
      }

      // 创建新备份（时间戳命名）
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').substring(0, 19);
      const backupPath = `${extensionPath}.backup.${timestamp}`;
      fs.copyFileSync(extensionPath, backupPath);
      console.log(`[补丁] ✅ 备份已创建: ${path.basename(backupPath)}`);

      // 同时维护一份 .backup 符号链接（兼容旧的 restoreBackup 逻辑）
      const legacyBackupPath = extensionPath + this.BACKUP_SUFFIX;
      try {
        if (fs.existsSync(legacyBackupPath)) fs.unlinkSync(legacyBackupPath);
        fs.copyFileSync(backupPath, legacyBackupPath);
      } catch (e) {
        // 兼容性副本创建失败不影响主流程
      }

      return { success: true, backupPath };
    } catch (error) {
      console.error('[补丁] 创建备份失败:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * 获取目录下所有备份文件（按修改时间升序）
   */
  static _getBackupFiles(dirPath) {
    try {
      return fs.readdirSync(dirPath)
        .filter(name => name.startsWith('extension.js.backup.'))
        .map(name => path.join(dirPath, name))
        .sort((a, b) => {
          try {
            return fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs;
          } catch { return 0; }
        });
    } catch { return []; }
  }

  /**
   * 找到最新的备份文件
   */
  static _findLatestBackup(dirPath) {
    const backups = this._getBackupFiles(dirPath);
    return backups.length > 0 ? backups[backups.length - 1] : null;
  }

  /**
   * 从备份恢复
   */
  static restoreBackup() {
    const extensionPath = this.getExtensionPath();
    if (!extensionPath) {
      console.error('[补丁] 无法获取扩展路径，恢复失败');
      return { success: false, error: '无法获取扩展路径' };
    }

    const backupPath = extensionPath + this.BACKUP_SUFFIX;

    try {
      // 检查备份是否存在
      if (!fs.existsSync(backupPath)) {
        console.warn('[补丁] 备份文件不存在');
        return { success: false, error: '备份文件不存在' };
      }

      // 恢复备份前必须确认备份本身是安全的
      const backupContent = fs.readFileSync(backupPath, 'utf-8');
      const check = this.validateWindsurfAuthSurface(backupContent);
      if (!check.ok || this.getKnownPatchMarkers(backupContent).length > 0) {
        return { success: false, error: `备份文件不是干净原版: ${check.error || '检测到补丁残留'}` };
      }
      const writeRes = this.writeValidatedExtension(extensionPath, backupContent, 'xinghuo-restore');
      if (!writeRes.success) return writeRes;
      console.log(`[补丁] ✅ 已从备份恢复: ${extensionPath}`);
      return { success: true };
    } catch (error) {
      console.error('[补丁] 恢复备份失败:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * 移除补丁
   */
  static removePatch() {
    console.log('[WindsurfPatchService] 开始移除补丁...');

    // 优先尝试从备份恢复
    const restoreResult = this.restoreBackup();
    if (restoreResult.success) {
      console.log('[补丁] ✅ 已通过备份恢复移除补丁');
      return { success: true, method: 'backup' };
    }

    // 如果没有备份，手动移除补丁代码
    console.log('[补丁] 备份不可用，尝试手动移除补丁代码...');

    try {
      const extensionPath = this.getExtensionPath();
      if (!extensionPath) {
        return { success: false, error: '无法获取扩展路径' };
      }

      let content = fs.readFileSync(extensionPath, 'utf-8');
      const originalSize = content.length;

      // 检查补丁是否存在
      if (!content.includes(this.PATCH_KEYWORD_1) && !content.includes(this.PATCH_KEYWORD_2)) {
        console.log('[补丁] 未检测到补丁，无需移除');
        return { success: true, method: 'none' };
      }

      // 移除 handleAuthTokenWithShit 函数
      const funcStart = content.indexOf('async handleAuthTokenWithShit');
      if (funcStart !== -1) {
        let braceCount = 0;
        let foundStart = false;
        let funcEnd = funcStart;

        for (let i = funcStart; i < Math.min(content.length, funcStart + 5000); i++) {
          if (content[i] === '{') {
            braceCount++;
            foundStart = true;
          } else if (content[i] === '}') {
            braceCount--;
            if (foundStart && braceCount === 0) {
              funcEnd = i + 1;
              break;
            }
          }
        }

        if (funcEnd > funcStart) {
          content = content.substring(0, funcStart) + content.substring(funcEnd);
          console.log('[补丁] 已移除 handleAuthTokenWithShit 函数');
        }
      }

      // 移除命令注册
      const cmdStart = content.indexOf('A.subscriptions.push(s.commands.registerCommand("windsurf.provideAuthTokenToAuthProviderWithShit"');
      if (cmdStart !== -1) {
        let parenCount = 0;
        let foundStart = false;
        let cmdEnd = cmdStart;

        for (let i = cmdStart; i < Math.min(content.length, cmdStart + 2000); i++) {
          if (content[i] === '(') {
            parenCount++;
            foundStart = true;
          } else if (content[i] === ')') {
            parenCount--;
            if (foundStart && parenCount === 0) {
              cmdEnd = i + 1;
              break;
            }
          }
        }

        if (cmdEnd > cmdStart) {
          content = content.substring(0, cmdStart) + content.substring(cmdEnd);
          console.log('[补丁] 已移除命令注册');
        }
      }

      const writeRes = this.writeValidatedExtension(extensionPath, content, 'xinghuo-remove');
      if (!writeRes.success) return writeRes;
      console.log(`[补丁] ✅ 补丁移除完成，文件减少 ${originalSize - content.length} 字符`);
      return { success: true, method: 'manual' };

    } catch (error) {
      console.error('[补丁] 移除补丁失败:', error);
      return { success: false, error: error.message };
    }
  }

  /**
   * 获取操作系统类型
   */
  static getOSType() {
    const platform = process.platform;
    switch (platform) {
      case 'win32':
        return 'windows';
      case 'darwin':
        return 'macos';
      case 'linux':
        return 'linux';
      default:
        return 'linux';
    }
  }

  /**
   * 获取所有可能的扩展路径
   */
  static getPossibleExtensionPaths() {
    const osType = this.getOSType();
    const paths = [];

    if (osType === 'windows') {
      const localAppData = process.env.LOCALAPPDATA || '';
      const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
      const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

      paths.push(
        // 用户安装路径（最常见）
        path.join(localAppData, 'Programs', 'Windsurf', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js'),
        // 系统安装路径
        path.join(programFiles, 'Windsurf', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js'),
        path.join(programFilesX86, 'Windsurf', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js')
      );

      // 支持自定义安装路径（如 e:\Windsurf\windsurf03\...）
      // 检查常见盘符
      const drives = ['C', 'D', 'E', 'F', 'G'];
      for (const drive of drives) {
        paths.push(
          path.join(`${drive}:`, 'Windsurf', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js'),
          path.join(`${drive}:`, 'Windsurf', 'Windsurf', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js'),
          // 支持带版本号的路径（如 windsurf03）
          path.join(`${drive}:`, 'Windsurf', 'windsurf03', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js'),
          path.join(`${drive}:`, 'Windsurf', 'windsurf02', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js'),
          path.join(`${drive}:`, 'Windsurf', 'windsurf01', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js')
        );
      }

      // ===== 动态路径发现：从运行进程/注册表/快捷方式推断 =====
      const { execSync } = require('child_process');
      const derivedExePaths = [];

      // 方式1: 从运行中的 Windsurf.exe 进程获取实际路径
      try {
        const wmicResult = execSync(
          'wmic process where "name=\'Windsurf.exe\'" get ExecutablePath /format:list',
          { encoding: 'utf-8', timeout: 5000, windowsHide: true }
        ).trim();
        const wmicMatch = wmicResult.match(/ExecutablePath=(.+)/);
        if (wmicMatch) derivedExePaths.push(wmicMatch[1].trim());
      } catch (e) {
        try {
          const psResult = execSync(
            'powershell -NoProfile -Command "(Get-Process Windsurf -ErrorAction SilentlyContinue | Select-Object -First 1).Path"',
            { encoding: 'utf-8', timeout: 5000, windowsHide: true }
          ).trim();
          if (psResult) derivedExePaths.push(psResult);
        } catch (e2) { }
      }

      // 方式2: 从 windsurf:// 协议注册表获取（最可靠：Windsurf 安装一定注册 URI 协议以响应 OAuth 回调）
      // 依次查 HKCU/HKLM/HKCR 三处，任一命中即可拿到 exe 路径
      try {
        const uriRegPaths = [
          'HKEY_CURRENT_USER\\Software\\Classes\\windsurf\\shell\\open\\command',
          'HKEY_LOCAL_MACHINE\\Software\\Classes\\windsurf\\shell\\open\\command',
          'HKEY_CLASSES_ROOT\\windsurf\\shell\\open\\command'
        ];
        for (const regPath of uriRegPaths) {
          try {
            const result = execSync(`reg query "${regPath}" /ve 2>nul`, { encoding: 'utf-8', timeout: 3000, windowsHide: true });
            const match = result.match(/REG_SZ\s+"?([A-Za-z]:[^"\r\n]+?Windsurf\.exe)"?/i);
            if (match && match[1]) {
              const exePathReg = match[1].trim();
              if (!derivedExePaths.includes(exePathReg)) {
                derivedExePaths.push(exePathReg);
                console.log('[WindsurfPatchService] 从 URI scheme 注册表发现: ' + exePathReg);
              }
            }
          } catch (innerE) { /* 项不存在则跳过 */ }
        }
      } catch (e) { }

      // 方式2b: 从 MUI Cache 读取（用户仅要运行过一次 Windsurf 路径就在这里，是“已安装但未运行”场景的核心反查）
      try {
        const muiResult = execSync(
          'reg query "HKCU\\SOFTWARE\\Microsoft\\Windows\\Shell\\MuiCache" 2>nul | findstr /I "Windsurf.exe"',
          { encoding: 'utf-8', shell: 'cmd.exe', timeout: 5000, maxBuffer: 4 * 1024 * 1024 }
        );
        const muiLines = muiResult.split('\n');
        for (const line of muiLines) {
          const m = line.match(/MuiCache\\([A-Za-z]:[^\s]+?Windsurf\.exe)(?:\.[A-Za-z]+)?\s+REG_/i);
          if (m && m[1]) {
            const exePath = m[1].trim();
            if (!derivedExePaths.includes(exePath)) {
              derivedExePaths.push(exePath);
              console.log('[WindsurfPatchService] 从 MUI Cache 发现: ' + exePath);
            }
          }
        }
      } catch (e) { /* MUI Cache 读不到也容错 */ }

      // 方式2c: 从应用兼容性助手 Store 读取（跟踪运行过的应用）
      try {
        const compatResult = execSync(
          'reg query "HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Compatibility Assistant\\Store" 2>nul | findstr /I "Windsurf.exe"',
          { encoding: 'utf-8', shell: 'cmd.exe', timeout: 5000, maxBuffer: 4 * 1024 * 1024 }
        );
        const compatLines = compatResult.split('\n');
        for (const line of compatLines) {
          const m = line.match(/([A-Za-z]:[^\s]+?Windsurf\.exe)/i);
          if (m && m[1]) {
            const exePath = m[1].trim();
            if (!derivedExePaths.includes(exePath)) {
              derivedExePaths.push(exePath);
              console.log('[WindsurfPatchService] 从应用兼容性助手发现: ' + exePath);
            }
          }
        }
      } catch (e) { /* 同上 */ }

      // 方式2d: 从主软件配置文件 customWindsurfPath 读取（主软件一旦找到路径会持久化到这里）
      try {
        const electron = require('electron');
        const appRef = electron && (electron.app || (electron.remote && electron.remote.app));
        if (appRef && typeof appRef.getPath === 'function') {
          const userDataPath = appRef.getPath('userData');
          const configFile = path.join(userDataPath, 'windsurf-app-config.json');
          if (fs.existsSync(configFile)) {
            let config = JSON.parse(fs.readFileSync(configFile, 'utf-8') || '{}');
            while (config && typeof config === 'object' && config.success !== undefined && config.config) {
              config = config.config;
            }
            if (config && config.customWindsurfPath && fs.existsSync(config.customWindsurfPath)) {
              const cfgExe = config.customWindsurfPath;
              if (!derivedExePaths.includes(cfgExe)) {
                derivedExePaths.push(cfgExe);
                console.log('[WindsurfPatchService] 从主软件配置发现: ' + cfgExe);
              }
            }
          }
        }
      } catch (e) { /* electron 不可用或配置读取失败 */ }

      // 方式3: 从开始菜单快捷方式反解（参考 chaogei 项目，最可靠）
      try {
        const appData = process.env.APPDATA || '';
        const startMenuDirs = [
          path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Windsurf'),
          path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Windsurf - Next')
        ];
        for (const smDir of startMenuDirs) {
          try {
            const smFiles = require('fs').readdirSync(smDir);
            for (const f of smFiles) {
              if (f.endsWith('.lnk')) {
                try {
                  const lnkFull = path.join(smDir, f);
                  const psCmd = `powershell -NoProfile -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut('${lnkFull.replace(/'/g, "''")}');$s.TargetPath"`;
                  const target = execSync(psCmd, { encoding: 'utf-8', timeout: 3000, windowsHide: true }).trim();
                  if (target && target.toLowerCase().includes('windsurf')) {
                    derivedExePaths.push(target);
                    console.log('[WindsurfPatchService] 从开始菜单发现: ' + target);
                  }
                } catch (e3) { }
              }
            }
          } catch (e2) { }
        }
      } catch (e) { }

      // 方式4: 从桌面快捷方式获取
      try {
        const desktopPath = path.join(process.env.USERPROFILE || '', 'Desktop');
        const psLnk = `powershell -NoProfile -Command "$s=(New-Object -COM WScript.Shell).CreateShortcut('${desktopPath}\\Windsurf.lnk');$s.TargetPath"`;
        const lnkTarget = execSync(psLnk, { encoding: 'utf-8', timeout: 3000, windowsHide: true }).trim();
        if (lnkTarget) derivedExePaths.push(lnkTarget);
      } catch (e) { }

      // 方式5: 从外部缓存路径获取
      if (this._cachedExePath) derivedExePaths.push(this._cachedExePath);

      // 将推断出的 exe 路径转换为扩展路径
      for (const exePath of derivedExePaths) {
        if (exePath) {
          const exeDir = path.dirname(exePath);
          const derivedPath = path.join(exeDir, 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js');
          paths.push(derivedPath);
          console.log(`[WindsurfPatchService] 动态发现路径: ${derivedPath}`);
        }
      }
    } else if (osType === 'macos') {
      paths.push(
        // Windsurf 标准版本
        '/Applications/Windsurf.app/Contents/Resources/app/extensions/windsurf/dist/extension.js',
        // Windsurf Next 版本
        '/Applications/Windsurf - Next.app/Contents/Resources/app/extensions/windsurf/dist/extension.js',
        // 用户目录下的 Applications
        path.join(process.env.HOME || '', 'Applications', 'Windsurf.app', 'Contents', 'Resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js'),
        path.join(process.env.HOME || '', 'Applications', 'Windsurf - Next.app', 'Contents', 'Resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js')
      );

      // ===== macOS 动态路径发现（覆盖安装在非常规位置、未运行场景）=====
      const { execSync: execSyncMac } = require('child_process');
      const derivedAppPaths = [];

      // mac1: 从主软件配置文件 customWindsurfPath 读取
      try {
        const electronMac = require('electron');
        const appRefMac = electronMac && (electronMac.app || (electronMac.remote && electronMac.remote.app));
        if (appRefMac && typeof appRefMac.getPath === 'function') {
          const userDataPath = appRefMac.getPath('userData');
          const configFile = path.join(userDataPath, 'windsurf-app-config.json');
          if (fs.existsSync(configFile)) {
            let config = JSON.parse(fs.readFileSync(configFile, 'utf-8') || '{}');
            while (config && typeof config === 'object' && config.success !== undefined && config.config) {
              config = config.config;
            }
            if (config && config.customWindsurfPath && fs.existsSync(config.customWindsurfPath)) {
              derivedAppPaths.push(config.customWindsurfPath);
              console.log('[WindsurfPatchService] macOS: 从主软件配置发现: ' + config.customWindsurfPath);
            }
          }
        }
      } catch (e) { /* electron 不可用 */ }

      // mac2: 从运行进程反查
      try {
        const result = execSyncMac('ps aux | grep -i "Windsurf.app/Contents/MacOS" | grep -v grep | head -1', { encoding: 'utf-8', timeout: 3000 });
        const m = result.match(/\/[^\s]+Windsurf[^\s]*\.app/i);
        if (m && !derivedAppPaths.includes(m[0])) derivedAppPaths.push(m[0]);
      } catch (e) { }

      // mac3: mdfind Bundle ID
      try {
        const r = execSyncMac('mdfind "kMDItemCFBundleIdentifier == \'*windsurf*\'" 2>/dev/null | head -10', { encoding: 'utf-8', timeout: 5000 });
        r.split('\n').forEach(line => {
          const t = line.trim();
          if (t.endsWith('.app') && !derivedAppPaths.includes(t)) {
            const bn = path.basename(t).toLowerCase();
            if (!bn.includes('xinghuo') && !bn.includes('account-manager')) derivedAppPaths.push(t);
          }
        });
      } catch (e) { }

      // mac4: mdfind FSName 按名字
      try {
        const r = execSyncMac('mdfind "kMDItemFSName == \'Windsurf.app\'" 2>/dev/null | head -10', { encoding: 'utf-8', timeout: 5000 });
        r.split('\n').forEach(line => {
          const t = line.trim();
          if (t.endsWith('.app') && !derivedAppPaths.includes(t)) {
            const bn = path.basename(t).toLowerCase();
            if (!bn.includes('xinghuo') && !bn.includes('account-manager')) derivedAppPaths.push(t);
          }
        });
      } catch (e) { }

      // mac5: LaunchServices 数据库
      try {
        const lsr = '/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister';
        const r = execSyncMac(`"${lsr}" -dump 2>/dev/null | grep -E 'path:.*Windsurf[^/]*\\.app' | head -10`, { encoding: 'utf-8', timeout: 10000, maxBuffer: 16 * 1024 * 1024 });
        r.split('\n').forEach(line => {
          const m = line.match(/path:\s*(\/[^\s]+Windsurf[^\s]*\.app)/);
          if (m && m[1]) {
            const t = m[1].trim();
            const bn = path.basename(t).toLowerCase();
            if (!bn.includes('xinghuo') && !bn.includes('account-manager') && !derivedAppPaths.includes(t)) derivedAppPaths.push(t);
          }
        });
      } catch (e) { }

      // mac6: 从外部缓存
      if (this._cachedExePath && this._cachedExePath.endsWith('.app') && !derivedAppPaths.includes(this._cachedExePath)) {
        derivedAppPaths.push(this._cachedExePath);
      }

      // 将 .app 路径转换为 extension.js 路径
      for (const appPath of derivedAppPaths) {
        const ext = path.join(appPath, 'Contents', 'Resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js');
        if (!paths.includes(ext)) {
          paths.push(ext);
          console.log('[WindsurfPatchService] macOS: 动态发现扩展路径: ' + ext);
        }
      }
    } else if (osType === 'linux') {
      // Linux 可能的路径
      paths.push(
        path.join('/opt', 'windsurf', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js'),
        path.join(process.env.HOME || '', '.local', 'share', 'windsurf', 'resources', 'app', 'extensions', 'windsurf', 'dist', 'extension.js')
      );
    }

    return paths;
  }

  /**
   * 获取 Windsurf 扩展文件路径
   */
  static getExtensionPath() {
    console.log('[WindsurfPatchService] 开始检测 Windsurf 扩展路径...');

    const possiblePaths = this.getPossibleExtensionPaths();

    for (const extensionPath of possiblePaths) {
      console.log(`[WindsurfPatchService] 尝试路径: ${extensionPath}`);

      if (fs.existsSync(extensionPath)) {
        try {
          const stats = fs.statSync(extensionPath);
          console.log(`[WindsurfPatchService] 找到 Windsurf 扩展: ${extensionPath}`);
          console.log(`[WindsurfPatchService] 文件大小: ${(stats.size / 1024 / 1024).toFixed(2)} MB`);
          return extensionPath;
        } catch (statError) {
          console.warn('[WindsurfPatchService] 无法获取文件统计信息:', statError);
        }
      }
    }

    console.error('[WindsurfPatchService] 所有可能的路径都不存在');
    return null;
  }

  /**
   * 检查补丁代码格式是否正确
   */
  static isPatchFormatCorrect(fileContent) {
    // 检查命令注册是否包含在 A.subscriptions.push 中
    const correctPattern = /A\.subscriptions\.push\s*\(\s*s\.commands\.registerCommand\s*\(\s*"windsurf\.provideAuthTokenToAuthProviderWithShit"/;
    return correctPattern.test(fileContent);
  }

  static URI_PATCH_MARKER = '/*xh-seamless-v1*/';
  static DIFF_ACCOUNT_PROMPT_MARKER = '/*xh-bypass-diff-account-v1*/';
  static URI_PATCH_OLD_MARKERS = ['/*xh-uri-v8432*/', '/*xh-uri-v8431*/', '/*xh-uri-v8430*/'];

  /**
   * 主体软件默认允许安装无感切号补丁，和参考项目保持一致。
   * 如需临时禁用，可设置 XINGHUO_DISABLE_INTERNAL_WINDSURF_PATCHES=1。
   */
  static isInternalPatchAllowed() {
    return process.env.XINGHUO_DISABLE_INTERNAL_WINDSURF_PATCHES !== '1';
  }

  /**
   * 校验 Windsurf 原生认证入口没有被补丁破坏。
   * 语法正确只是第一层，还必须保留登录/登出/Token 注入命令注册关键面。
   */
  static validateWindsurfAuthSurface(content) {
    try {
      new vm.Script(content);
    } catch (e) {
      return { ok: false, error: `JS 语法错误: ${e && e.message ? e.message : String(e)}` };
    }

    const requiredTokens = [
      'registerAuthHandlers=function',
      '.subscriptions.push(',
      'PROVIDE_AUTH_TOKEN_TO_AUTH_PROVIDER',
      'LOGIN_WITH_REDIRECT',
      'LOGIN_WITH_AUTH_TOKEN',
      'CANCEL_LOGIN',
      'LOGOUT'
    ];
    const missing = requiredTokens.filter(token => !content.includes(token));
    if (missing.length > 0) {
      return { ok: false, error: `Windsurf 原生认证入口缺失: ${missing.join(', ')}` };
    }
    if (content.includes('EXTENSION_COMMAND_IDS;,')) {
      return { ok: false, error: '检测到已知损坏片段 EXTENSION_COMMAND_IDS;,' };
    }
    return { ok: true };
  }

  /**
   * 汇总所有主体软件/插件历史上写入过 extension.js 的高风险 marker。
   * 修复和 baseline 选择必须用这张表，不能只认最早的两个旧 marker。
   */
  static getRiskyPatchMarkers(content) {
    const markers = [
      'xinghuoHandleAuthToken',
      this.PATCH_KEYWORD_1,
      this.PATCH_KEYWORD_2,
      this.SHIT_VERSION_MARKER,
      ...this.SHIT_LEGACY_VERSION_MARKERS,
      ...this.URI_PATCH_OLD_MARKERS,
      '/*xh-ac-a*/',
      '/*xh-ac-b*/',
      '/*xh-ac-c*/',
      '/*xh-ac-d*/',
      '/*xh-ac-h*/',
      '/*xh-ac-j*/',
      '/*WF_FP*/',
      '/*WF_IID*/'
    ];
    return Array.from(new Set(markers.filter(marker => marker && content.includes(marker))));
  }

  /**
   * 所有已知补丁 marker。用于判断备份是否干净；当前有效补丁不算“风险”，但也不能当原版备份。
   */
  static getKnownPatchMarkers(content) {
    const markers = [
      this.URI_PATCH_MARKER,
      this.DIFF_ACCOUNT_PROMPT_MARKER,
      ...this.URI_PATCH_OLD_MARKERS,
      this.PATCH_KEYWORD_1,
      this.PATCH_KEYWORD_2,
      this.SHIT_VERSION_MARKER,
      ...this.SHIT_LEGACY_VERSION_MARKERS,
      'xinghuoHandleAuthToken',
      '/*xh-ac-a*/',
      '/*xh-ac-b*/',
      '/*xh-ac-c*/',
      '/*xh-ac-d*/',
      '/*xh-ac-h*/',
      '/*xh-ac-j*/',
      '/*WF_FP*/',
      '/*WF_IID*/'
    ];
    return Array.from(new Set(markers.filter(marker => marker && content.includes(marker))));
  }

  /**
   * 原子写入 extension.js：写前/写后都校验认证入口。
   * 一旦写后校验失败，立即尝试恢复干净备份，避免用户登录/Cascade 被坏文件卡死。
   */
  static writeValidatedExtension(extensionPath, content, tmpSuffix = 'xinghuo-safe') {
    const before = this.validateWindsurfAuthSurface(content);
    if (!before.ok) {
      return { success: false, error: before.error };
    }

    const tmpPath = `${extensionPath}.${tmpSuffix}.tmp`;
    try {
      fs.writeFileSync(tmpPath, content, 'utf-8');
      fs.renameSync(tmpPath, extensionPath);
    } catch (e) {
      try { fs.unlinkSync(tmpPath); } catch (_) {}
      return { success: false, error: e && e.message ? e.message : String(e) };
    }

    const written = fs.readFileSync(extensionPath, 'utf-8');
    const after = this.validateWindsurfAuthSurface(written);
    if (!after.ok) {
      const restored = this.restoreCleanBackup();
      return {
        success: false,
        error: `写后校验失败: ${after.error || '未知错误'}。${restored.success ? '已自动恢复干净备份' : `自动恢复失败: ${restored.error || '未知错误'}`}`
      };
    }
    return { success: true };
  }

  /**
   * 从本地备份里选择一份真正干净的 extension.js 恢复。
   */
  static restoreCleanBackup() {
    const extensionPath = this.getExtensionPath();
    if (!extensionPath) return { success: false, error: '无法获取扩展路径' };
    const extensionDir = path.dirname(extensionPath);
    const candidates = [
      extensionPath + this.BACKUP_SUFFIX,
      ...this._getBackupFiles(extensionDir)
    ].filter(Boolean);

    for (const backupPath of candidates) {
      try {
        if (!fs.existsSync(backupPath)) continue;
        const content = fs.readFileSync(backupPath, 'utf-8');
        const check = this.validateWindsurfAuthSurface(content);
        if (check.ok && this.getKnownPatchMarkers(content).length === 0) {
          const writeRes = this.writeValidatedExtension(extensionPath, content, 'xinghuo-restore');
          if (!writeRes.success) return writeRes;
          return { success: true, backupPath };
        }
      } catch (_) {
        // 单个备份不可读时继续找下一份
      }
    }
    return { success: false, error: '未找到干净的 extension.js 备份' };
  }

  /**
   * 启动/切号前自愈：只修复已经损坏或残留补丁的 extension.js，不安装任何新补丁。
   */
  static healBrokenExtension() {
    const extensionPath = this.getExtensionPath();
    if (!extensionPath || !fs.existsSync(extensionPath)) {
      return { success: false, repaired: false, error: '未找到 Windsurf extension.js' };
    }
    const content = fs.readFileSync(extensionPath, 'utf-8');
    const check = this.validateWindsurfAuthSurface(content);
    const markers = this.getRiskyPatchMarkers(content);
    if (check.ok && markers.length === 0) {
      return { success: true, repaired: false, message: 'Windsurf 原生认证文件正常' };
    }
    const restored = this.restoreCleanBackup();
    if (restored.success) {
      return {
        success: true,
        repaired: true,
        message: `检测到 Windsurf 认证文件异常并已恢复（${check.ok ? '' : check.error}${markers.length > 0 ? `；补丁残留: ${markers.join(', ')}` : ''}）`
      };
    }
    return {
      success: false,
      repaired: false,
      error: `检测到 Windsurf 认证文件异常，但自动恢复失败: ${restored.error || '未知错误'}`
    };
  }

  /**
   * 获取补丁的类型
   */
  static getPatchType(content) {
    const authCheck = this.validateWindsurfAuthSurface(content);
    if (!authCheck.ok) {
      return 'broken';
    }
    if (content.includes(this.URI_PATCH_MARKER) || content.includes(this.DIFF_ACCOUNT_PROMPT_MARKER)) {
      return 'seamless-patch';
    }
    if (this.URI_PATCH_OLD_MARKERS.some(m => content.includes(m))) {
      return 'uri-patch';
    }
    if (content.includes('Failed to handle OAuth callback') && content.includes('new URLSearchParams')) {
      return 'simple-patch';
    }
    if (content.includes(this.PATCH_KEYWORD_1) && content.includes(this.PATCH_KEYWORD_2)) {
      return 'old-patch';
    }
    return 'none';
  }

  /**
   * 括号匹配辅助算法
   */
  static _findMatchingBraceIndex(content, openBraceIdx) {
    let count = 1;
    for (let i = openBraceIdx + 1; i < content.length; i++) {
      if (content[i] === '{') count++;
      else if (content[i] === '}') {
        count--;
        if (count === 0) return i;
      }
    }
    return -1;
  }

  static _buildUriPatchCode(argName, refreshModName, origElseBranch) {
    return (
      `this._uriHandler.event(async ${argName}=>{` +
        this.URI_PATCH_MARKER +
        `if("/refresh-authentication-session"===${argName}.path){` +
          `(0,${refreshModName}.refreshAuthenticationSession)();` +
        `}else{` +
          `try{` +
            `const t=new URLSearchParams(${argName}.fragment||${argName}.query||"").get("access_token");` +
            `if(t){await this.handleAuthToken(t)}` +
            `else{this._loginInProgress||await this.maybeHandleUriWithToken(${argName})}` +
          `}catch(e){console.error("[Windsurf] Failed to handle OAuth callback:",e)}` +
        `}` +
      `})`
    );
  }

  /**
   * 模仿参考项目：把不同账号登录确认框的条件替换为 if(true)，保留原始 body。
   */
  static _bypassDifferentAccountPrompt(content) {
    if (content.includes(this.DIFF_ACCOUNT_PROMPT_MARKER)) {
      return { content, changed: false, alreadyPatched: true };
    }

    const promptPattern = /if\((?:'|")Yes(?:'|")\s*(===|!==)\s*await\s+[A-Za-z0-9_$]+\.window\.showWarningMessage\([A-Za-z0-9_$]+,\{modal:(?:!0|true)\},(?:'|")Yes(?:'|")\)\)/g;
    let changed = false;
    const next = content.replace(promptPattern, (match, operator, offset) => {
      const index = content.indexOf(match);
      if (index === -1) return match;
      const context = content.slice(Math.max(0, index - 350), Math.min(content.length, index + match.length + 250));
      if (!context.includes('Are you sure you want to log in using a different account?')) {
        return match;
      }
      changed = true;
      return `if(${this.DIFF_ACCOUNT_PROMPT_MARKER}${operator === '!==' ? 'false' : 'true'})`;
    });

    return { content: next, changed, alreadyPatched: false };
  }

  /**
   * 模仿参考项目：移除原生登录流程里的 180 秒等待限制。
   */
  static _removeLoginTimeout(content) {
    const timeoutPattern = /,new Promise\(\((\w+),(\w+)\)=>setTimeout\(\(\)=>\{(\w+)\(new (\w+)\)\},18e4\)\)/g;
    let changed = false;
    const next = content.replace(timeoutPattern, (match, _resolveVar, rejectVar1, rejectVar2) => {
      if (rejectVar1 !== rejectVar2) return match;
      changed = true;
      return '';
    });
    return { content: next, changed };
  }

  /**
   * 清除文件内容中的旧版补丁（handleAuthTokenWithShit 及命令注册）
   */
  static cleanShitPatchesFromContent(content) {
    let newContent = content;

    // 1. 清除 handleAuthTokenWithShit 函数定义
    while (true) {
      const funcStart = newContent.indexOf('async handleAuthTokenWithShit');
      if (funcStart === -1) break;
      
      let braceCount = 0;
      let foundStart = false;
      let funcEnd = -1;
      for (let i = funcStart; i < newContent.length; i++) {
        if (newContent[i] === '{') {
          braceCount++;
          foundStart = true;
        } else if (newContent[i] === '}') {
          braceCount--;
          if (foundStart && braceCount === 0) {
            funcEnd = i + 1;
            break;
          }
        }
      }
      
      if (funcEnd !== -1) {
        newContent = newContent.substring(0, funcStart) + newContent.substring(funcEnd);
      } else {
        break;
      }
    }

    // 2. 清除 provideAuthTokenToAuthProviderWithShit 命令注册
    const keyword = 'windsurf.provideAuthTokenToAuthProviderWithShit';
    while (true) {
      const kwIdx = newContent.indexOf(keyword);
      if (kwIdx === -1) break;
      
      let pushStart = newContent.lastIndexOf('A.subscriptions.push', kwIdx);
      if (pushStart !== -1 && kwIdx - pushStart < 200) {
        const markerCheck = newContent.substring(Math.max(0, pushStart - 30), pushStart);
        if (markerCheck.includes('/*xh-shit-')) {
          pushStart = newContent.lastIndexOf('/*xh-shit-', pushStart);
        }
        
        const openParen = newContent.indexOf('(', pushStart);
        if (openParen !== -1) {
          let parenCount = 1;
          let pushEnd = -1;
          for (let i = openParen + 1; i < newContent.length; i++) {
            if (newContent[i] === '(') parenCount++;
            else if (newContent[i] === ')') {
              parenCount--;
              if (parenCount === 0) {
                pushEnd = i + 1;
                break;
              }
            }
          }
          
          if (pushEnd !== -1) {
            newContent = newContent.substring(0, pushStart) + newContent.substring(pushEnd);
            continue;
          }
        }
      }
      
      newContent = newContent.replace(keyword, '');
    }

    // 3. 清理残留的旧标记（如果有）
    newContent = newContent.replace(/\/\*xh-shit-v\d+\*\//g, '');

    return newContent;
  }

  /**
   * 检查补丁是否已应用
   */
  static async isPatchApplied() {
    console.log('[WindsurfPatchService] 开始检查补丁是否已应用...');

    try {
      const extensionPath = this.getExtensionPath();
      if (!extensionPath) {
        console.warn('[WindsurfPatchService] 无法获取 Windsurf 扩展路径，补丁检查失败');
        return false;
      }

      console.log('[WindsurfPatchService] 读取扩展文件内容...');
      const fileContent = fs.readFileSync(extensionPath, 'utf-8');
      console.log(`[WindsurfPatchService] 文件内容长度: ${fileContent.length} 字符`);

      const patchType = this.getPatchType(fileContent);
      console.log(`[WindsurfPatchService] 检测到补丁类型: ${patchType}`);

      if (patchType === 'broken') {
        console.warn('[WindsurfPatchService] 检测到 Windsurf 认证文件损坏，尝试自动恢复干净备份...');
        const healRes = this.healBrokenExtension();
        if (healRes.success && healRes.repaired) {
          console.log('[WindsurfPatchService] ✓ 已自动恢复损坏的认证文件');
        } else if (!healRes.success) {
          console.warn(`[WindsurfPatchService] 自动恢复失败: ${healRes.error || '未知错误'}`);
        }
        return false;
      }

      if (patchType !== 'none') {
        // 如果是 URI 补丁，必须包含最新的 URI_PATCH_MARKER 才判定为就绪。
        // 如果是旧版，返回 false 以便主程序能触发重写并自动重启。
        if (patchType === 'uri-patch') {
          const hasLatest = fileContent.includes(this.URI_PATCH_MARKER);
          if (hasLatest) {
            console.log('[WindsurfPatchService] ✓ 检测到最新版 URI 补丁已应用');
            return true;
          }
          console.log('[WindsurfPatchService] ⚠️ 检测到旧版 URI 补丁，标记为未就绪以触发升级重载');
          return false;
        }
        console.log(`[WindsurfPatchService] ✓ 检测到有效的补丁已应用 (${patchType})`);
        return true;
      }

      console.log('[WindsurfPatchService] 补丁未应用');
      return false;
    } catch (error) {
      console.error('[WindsurfPatchService] 检查补丁状态失败:', error);
      return false;
    }
  }

  /**
   * 检查补丁版本水印（学 wf-swap 1.2.8 / 对齐插件 WindsurfSwitch-main）
   *
   * 返回字段：
   *   - applied: 补丁已应用（PATCH_KEYWORD_1 + PATCH_KEYWORD_2 同时命中）
   *   - hasCurrentVersionMarker: 是否带当前版本水印 SHIT_VERSION_MARKER
   *   - hasLegacyVersionMarker: 是否命中 SHIT_LEGACY_VERSION_MARKERS 中的旧版本
   *   - needsUpgrade: applied=true 但缺当前版本水印（旧版本插件遗留），建议 forceReapply
   *   - currentVersion: 当前补丁版本号
   *   - error: 检测失败时的错误信息
   *
   * 不影响 isPatchApplied() 的旧逻辑，仅作为升级期诊断使用。
   */
  static getPatchStatus() {
    try {
      const extensionPath = this.getExtensionPath();
      if (!extensionPath) {
        return { applied: false, canApply: false, error: 'Windsurf 扩展路径未找到' };
      }
      if (!fs.existsSync(extensionPath)) {
        return { applied: false, canApply: false, error: '扩展文件不存在' };
      }
      const content = fs.readFileSync(extensionPath, 'utf-8');
      const hasKeyword1 = content.includes(this.PATCH_KEYWORD_1);
      const hasKeyword2 = content.includes(this.PATCH_KEYWORD_2);
      const applied = hasKeyword1 && hasKeyword2;
      const hasCurrentVersionMarker = content.includes(this.SHIT_VERSION_MARKER);
      const hasLegacyVersionMarker = this.SHIT_LEGACY_VERSION_MARKERS.some(m => content.includes(m));
      const needsUpgrade = applied && !hasCurrentVersionMarker;
      return {
        applied,
        canApply: true,
        hasCurrentVersionMarker,
        hasLegacyVersionMarker,
        needsUpgrade,
        currentVersion: this.SHIT_PATCH_VERSION
      };
    } catch (e) {
      return { applied: false, canApply: false, error: e && e.message ? e.message : String(e) };
    }
  }

  /**
   * 检查文件是否可读
   */
  static isFileAccessible(filePath) {
    console.log(`[WindsurfPatchService] 检查文件读取权限: ${filePath}`);

    try {
      fs.accessSync(filePath, fs.constants.R_OK);
      console.log('[WindsurfPatchService] 文件可读');
      return true;
    } catch (error) {
      console.error('[WindsurfPatchService] 文件不可读:', error);
      return false;
    }
  }

  /**
   * 检查文件是否可写
   */
  static isFileWritable(filePath) {
    console.log(`[WindsurfPatchService] 检查文件写入权限: ${filePath}`);

    try {
      fs.accessSync(filePath, fs.constants.W_OK);
      console.log('[WindsurfPatchService] 文件可写');
      return true;
    } catch (error) {
      console.error('[WindsurfPatchService] 文件不可写:', error);
      return false;
    }
  }

  /**
   * 获取权限修复建议
   */
  static getPermissionFixSuggestion(filePath) {
    const osType = this.getOSType();

    switch (osType) {
      case 'windows':
        return `请以管理员身份运行应用，或者手动修改文件权限：\n右键点击文件 → 属性 → 安全 → 编辑权限`;

      case 'macos':
      case 'linux':
        return `请在终端中运行以下命令修改权限：\nsudo chmod +w "${filePath}"`;

      default:
        return `请检查文件权限并确保有写入权限：${filePath}`;
    }
  }

  /**
   * 检查写入权限
   */
  static checkWritePermission() {
    console.log('[WindsurfPatchService] 开始检查写入权限...');

    try {
      const extensionPath = this.getExtensionPath();

      if (!extensionPath) {
        console.error('[WindsurfPatchService] Windsurf 安装未找到');
        return {
          hasPermission: false,
          error: "Windsurf installation not found. Please ensure Windsurf is installed."
        };
      }

      console.log('[WindsurfPatchService] 检查文件读取权限...');
      if (!this.isFileAccessible(extensionPath)) {
        console.error('[WindsurfPatchService] 文件不可读');
        return {
          hasPermission: false,
          error: `Cannot read Windsurf extension file at: ${extensionPath}`
        };
      }

      console.log('[WindsurfPatchService] 检查文件写入权限...');
      if (!this.isFileWritable(extensionPath)) {
        console.error('[WindsurfPatchService] 文件不可写');
        const suggestion = this.getPermissionFixSuggestion(extensionPath);
        return {
          hasPermission: false,
          error: `Insufficient permissions to modify Windsurf extension at: ${extensionPath}\n\n${suggestion}`
        };
      }

      console.log('[WindsurfPatchService] 权限检查通过');
      return {
        hasPermission: true
      };
    } catch (error) {
      console.error('[WindsurfPatchService] 权限检查失败:', error);
      return {
        hasPermission: false,
        error: `权限检查失败: ${error instanceof Error ? error.message : '未知错误'}`
      };
    }
  }

  /**
   * 自动确保扩展文件可写
   * L1：静默 chmod（owner 是当前用户时直接生效，零弹窗）
   * L2：系统提权 chmod（macOS osascript / Linux pkexec / Windows UAC）
   * 同一进程内用户取消过提权后，本会话不再弹窗，直接降级
   * @param {string} filePath - 目标文件路径
   * @param {string} [reason] - 用于提权弹窗的中文说明
   * @returns {Promise<{success:boolean, method?:string, error?:string, userCancelled?:boolean}>}
   */
  static async ensureWritePermission(filePath, reason) {
    // 已经可写就直接返回，节省一次 stat
    try {
      fs.accessSync(filePath, fs.constants.W_OK);
      return { success: true, method: 'already-writable' };
    } catch (_) { /* 不可写，继续 */ }

    // L1：静默 chmod（适用于 owner 是当前进程用户的常见情况）
    const silent = this._attemptSilentChmod(filePath);
    if (silent.success) {
      console.log('[WindsurfPatchService] ✓ L1 静默 chmod 成功');
      return { success: true, method: 'silent-chmod' };
    }
    console.log(`[WindsurfPatchService] L1 静默 chmod 未生效: ${silent.error || '无权限'}`);

    // 本会话已被用户取消过提权，不再骚扰
    if (this._elevationDeclined) {
      return { success: false, error: '本会话已取消过系统提权，跳过 L2', userCancelled: true };
    }

    // L2：系统提权 chmod
    console.log('[WindsurfPatchService] 进入 L2 系统提权 chmod 流程...');
    const elevated = await this._attemptElevatedChmod(filePath, reason || '修改 Windsurf 扩展文件权限');
    if (elevated.success) {
      console.log('[WindsurfPatchService] ✓ L2 系统提权 chmod 成功');
      return { success: true, method: 'elevated-chmod' };
    }
    if (elevated.userCancelled) {
      this._elevationDeclined = true;
      console.warn('[WindsurfPatchService] 用户取消系统提权，本会话后续切号将走降级路径');
    } else {
      console.error(`[WindsurfPatchService] L2 系统提权 chmod 失败: ${elevated.error}`);
    }
    return {
      success: false,
      error: elevated.error || '提权失败',
      userCancelled: !!elevated.userCancelled
    };
  }

  /**
   * L1：静默尝试给文件加写位
   * 仅在文件 owner 是当前进程用户时有效（macOS/Linux），Windows 上 fs.chmodSync
   * 对 NTFS ACL 影响有限，仍尝试一次以便兼容某些场景
   */
  static _attemptSilentChmod(filePath) {
    try {
      const stats = fs.statSync(filePath);
      // macOS/Linux：先校验 owner，避免无意义调用
      if (process.platform !== 'win32' && typeof process.getuid === 'function') {
        if (stats.uid !== process.getuid()) {
          return { success: false, error: `owner uid=${stats.uid} 非当前用户` };
        }
      }
      const currentMode = stats.mode & 0o777;
      const newMode = currentMode | 0o200; // 给 owner 加写位
      if (newMode !== currentMode) {
        fs.chmodSync(filePath, newMode);
      }
      // 二次验证
      fs.accessSync(filePath, fs.constants.W_OK);
      return { success: true };
    } catch (e) {
      return { success: false, error: e && e.message ? e.message : String(e) };
    }
  }

  /**
   * L2：调用系统提权对话框给文件加写位
   * - macOS: osascript with administrator privileges
   * - Linux: pkexec
   * - Windows: PowerShell Start-Process -Verb RunAs + icacls
   */
  static async _attemptElevatedChmod(filePath, reason) {
    const { execFile } = require('child_process');
    const { promisify } = require('util');
    const execFileAsync = promisify(execFile);
    const platform = process.platform;

    try {
      if (platform === 'darwin') {
        // 转义路径中的双引号和反斜杠，防止 AppleScript 注入
        const escaped = filePath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const safeReason = String(reason || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        const script = `do shell script "/bin/chmod a+w \\"${escaped}\\"" with administrator privileges with prompt "星火无痕换号需要${safeReason}以启用无感切号"`;
        await execFileAsync('osascript', ['-e', script], { timeout: 120000 });
      } else if (platform === 'linux') {
        // pkexec 不存在或拒绝时会抛错，由 catch 处理
        await execFileAsync('pkexec', ['chmod', 'a+w', filePath], { timeout: 120000 });
      } else if (platform === 'win32') {
        // 使用 PowerShell Start-Process -Verb RunAs 触发 UAC，再用 icacls 给 BUILTIN\Users 加 Modify 权限
        // *S-1-5-32-545 是 BUILTIN\Users 的跨语言 SID
        const psPath = filePath.replace(/'/g, "''"); // PowerShell 单引号转义
        const psCmd = `$ErrorActionPreference='Stop'; Start-Process -FilePath 'icacls.exe' -ArgumentList @('${psPath}', '/grant', '*S-1-5-32-545:(M)') -Verb RunAs -Wait -WindowStyle Hidden`;
        await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
          timeout: 120000,
          windowsHide: true
        });
      } else {
        return { success: false, error: `不支持的平台: ${platform}` };
      }

      // 验证写权限
      try {
        fs.accessSync(filePath, fs.constants.W_OK);
      } catch (verifyErr) {
        return { success: false, error: `提权命令执行后仍不可写: ${verifyErr.message}` };
      }
      return { success: true };
    } catch (e) {
      const msg = (e.stderr && e.stderr.toString()) || e.message || String(e);
      // 识别用户取消信号
      const isCancelled = (
        // macOS osascript: -128 = User canceled
        msg.includes('-128') || /user\s+can(c|ce)+elled?/i.test(msg) ||
        // Linux pkexec: exit code 126 = not authorized
        e.code === 126 || /not authorized/i.test(msg) ||
        // Windows UAC 取消: 1223 (ERROR_CANCELLED) / 'The operation was canceled by the user'
        msg.includes('1223') || /operation was can(c|ce)+elled? by the user/i.test(msg) ||
        // pkexec 不存在
        e.code === 'ENOENT'
      );
      if (e.code === 'ENOENT') {
        return { success: false, error: `提权工具不可用 (${platform === 'linux' ? 'pkexec' : 'system'})`, userCancelled: false };
      }
      return { success: false, error: msg, userCancelled: isCancelled };
    }
  }

  /**
   * 搜索所有可能的 handleAuthToken 函数变体
   * 返回所有找到的匹配项及其上下文
   */
  static searchAllHandleAuthTokenVariants(fileContent) {
    const results = [];

    // 搜索所有包含 handleAuthToken 的位置
    let searchIndex = 0;
    while (true) {
      const index = fileContent.indexOf('handleAuthToken', searchIndex);
      if (index === -1) break;

      // 跳过已经处理过的位置（避免重复）
      if (results.some(r => Math.abs(r.index - index) < 50)) {
        searchIndex = index + 1;
        continue;
      }

      // 提取上下文（前后各 500 字符）
      const start = Math.max(0, index - 500);
      const end = Math.min(fileContent.length, index + 1000);
      const context = fileContent.substring(start, end);

      // 尝试找到函数的开始和结束
      let functionStart = index;
      let functionEnd = index;

      // 向前查找 async 关键字（扩大搜索范围）
      for (let i = index; i >= Math.max(0, index - 200); i--) {
        if (fileContent.substring(i, i + 5) === 'async') {
          functionStart = i;
          break;
        }
      }

      // 如果没找到 async，检查是否是方法定义（如 handleAuthToken(A)）
      if (functionStart === index) {
        // 检查前面是否有空格或换行，以及后面是否有括号
        const beforeChar = fileContent[index - 1];
        const afterHandleAuthToken = fileContent.substring(index, index + 20);
        if (/\s/.test(beforeChar) && afterHandleAuthToken.includes('(')) {
          // 这可能是函数定义，尝试向前查找更多
          for (let i = index - 1; i >= Math.max(0, index - 300); i--) {
            if (fileContent.substring(i, i + 5) === 'async') {
              functionStart = i;
              break;
            }
            // 如果遇到其他函数或类定义的结束，停止搜索
            if (fileContent[i] === '}' || fileContent[i] === ';') {
              break;
            }
          }
        }
      }

      // 向后查找函数结束（扩大搜索范围）
      let braceCount = 0;
      let foundStart = false;
      let parenCount = 0;
      let foundParen = false;

      // 先找到函数参数列表的结束
      for (let i = index; i < Math.min(fileContent.length, index + 200); i++) {
        if (fileContent[i] === '(') {
          parenCount++;
          foundParen = true;
        } else if (fileContent[i] === ')') {
          parenCount--;
          if (foundParen && parenCount === 0) {
            // 找到参数列表结束，继续查找函数体
            for (let j = i + 1; j < Math.min(fileContent.length, i + 5000); j++) {
              if (fileContent[j] === '{') {
                braceCount++;
                foundStart = true;
              } else if (fileContent[j] === '}') {
                braceCount--;
                if (foundStart && braceCount === 0) {
                  functionEnd = j + 1;
                  break;
                }
              }
            }
            break;
          }
        }
      }

      // 如果没找到完整的函数，尝试更宽松的匹配
      if (!foundStart || functionEnd === index) {
        // 从 handleAuthToken 位置开始，查找第一个 { 和匹配的 }
        braceCount = 0;
        foundStart = false;
        for (let i = index; i < Math.min(fileContent.length, index + 5000); i++) {
          if (fileContent[i] === '{') {
            braceCount++;
            foundStart = true;
          } else if (fileContent[i] === '}') {
            braceCount--;
            if (foundStart && braceCount === 0) {
              functionEnd = i + 1;
              break;
            }
          }
        }
      }

      const functionText = fileContent.substring(functionStart, functionEnd);

      // 只添加有效的函数（长度合理且包含关键特征）
      if (functionText.length > 50 && functionText.length < 10000) {
        results.push({
          index: functionStart,
          context: context,
          functionText: functionText.substring(0, 500), // 限制长度
          hasRegisterUser: functionText.includes('registerUser'),
          hasSecretsStore: functionText.includes('secrets.store'),
          hasApiKey: functionText.includes('apiKey'),
          length: functionText.length
        });
      }

      searchIndex = index + 1;
    }

    return results;
  }

  /**
   * 使用更灵活的方式查找 handleAuthToken 函数
   * 支持多种可能的函数签名变体
   */
  static findHandleAuthTokenFunction(fileContent) {
    console.log('[WindsurfPatchService] 开始搜索 handleAuthToken 函数...');

    // 方法1: 精确匹配原始字符串
    let index = fileContent.indexOf(this.ORIGINAL_HANDLE_AUTH_TOKEN);
    if (index !== -1) {
      console.log('[WindsurfPatchService] 方法1成功: 精确匹配');
      return { index, method: 'exact', length: this.ORIGINAL_HANDLE_AUTH_TOKEN.length };
    }
    console.log('[WindsurfPatchService] 方法1失败: 精确匹配未找到');

    // 方法2: 使用正则表达式匹配关键部分（改进版，支持多行匹配）
    // 匹配 async handleAuthToken(...) { ... registerUser ... apiKey ... secrets.store ... }
    const patterns = [
      // 模式1: 匹配 async handleAuthToken 开头，包含 registerUser 和 secrets.store（支持多行）
      /async\s+handleAuthToken\s*\([^)]*\)\s*\{[\s\S]*?registerUser[\s\S]*?secrets\.store[\s\S]*?\}/,
      // 模式2: 更宽松的匹配，只要包含关键特征（支持多行）
      /async\s+handleAuthToken[\s\S]*?registerUser[\s\S]*?apiKey[\s\S]*?secrets\.store[\s\S]*?\}/,
      // 模式3: 匹配压缩后的代码格式（单行）
      /async\s+handleAuthToken\([^)]*\)\{[^}]*registerUser[^}]*apiKey[^}]*secrets\.store[^}]*\}/,
      // 模式4: 匹配包含 handleAuthToken 和关键特征的位置（更宽松）
      /async\s+handleAuthToken[\s\S]{0,5000}?registerUser[\s\S]{0,5000}?secrets\.store[\s\S]{0,5000}?\}/,
    ];

    for (let i = 0; i < patterns.length; i++) {
      const match = fileContent.match(patterns[i]);
      if (match) {
        const index = match.index;
        const matchedText = match[0];
        console.log(`[WindsurfPatchService] 使用模式 ${i + 1} 找到 handleAuthToken 函数，位置: ${index}, 长度: ${matchedText.length}`);
        return { index, method: `pattern${i + 1}`, length: matchedText.length, matchedText };
      }
    }

    // 方法3: 使用 searchAllHandleAuthTokenVariants 查找所有变体，然后选择最佳匹配
    console.log('[WindsurfPatchService] 方法3: 使用变体搜索...');
    const allVariants = this.searchAllHandleAuthTokenVariants(fileContent);
    if (allVariants.length > 0) {
      // 优先选择包含 registerUser 和 secrets.store 的变体
      const bestMatch = allVariants.find(v => v.hasRegisterUser && v.hasSecretsStore && v.hasApiKey) ||
        allVariants.find(v => v.hasRegisterUser && v.hasSecretsStore) ||
        allVariants[0];

      if (bestMatch) {
        console.log(`[WindsurfPatchService] 使用变体搜索找到 handleAuthToken 函数，位置: ${bestMatch.index}, 长度: ${bestMatch.length}`);
        return { index: bestMatch.index, method: 'variant', length: bestMatch.length };
      }
    }

    // 方法4: 查找包含关键字符串的位置
    const keywords = ['handleAuthToken', 'registerUser', 'secrets.store', 'sessionsSecretKey'];
    const keywordPositions = keywords.map(kw => fileContent.indexOf(kw)).filter(pos => pos !== -1);

    if (keywordPositions.length >= 3) {
      // 找到包含这些关键字的区域
      const minPos = Math.min(...keywordPositions);
      const maxPos = Math.max(...keywordPositions);
      const context = fileContent.substring(Math.max(0, minPos - 200), Math.min(fileContent.length, maxPos + 1000));

      // 在这个区域内查找 async handleAuthToken
      const asyncIndex = context.indexOf('async handleAuthToken');
      if (asyncIndex === -1) {
        // 如果找不到 async handleAuthToken，尝试查找 handleAuthToken(
        const handleAuthTokenIndex = context.indexOf('handleAuthToken(');
        if (handleAuthTokenIndex !== -1) {
          // 向前查找 async 关键字
          const beforeContext = fileContent.substring(Math.max(0, Math.max(0, minPos - 200) + handleAuthTokenIndex - 50), Math.max(0, minPos - 200) + handleAuthTokenIndex);
          if (beforeContext.includes('async')) {
            const actualIndex = Math.max(0, minPos - 200) + handleAuthTokenIndex - beforeContext.lastIndexOf('async');
            // 尝试找到函数的结束位置
            let braceCount = 0;
            let foundStart = false;
            let functionEnd = actualIndex;

            for (let i = actualIndex; i < Math.min(fileContent.length, actualIndex + 3000); i++) {
              if (fileContent[i] === '{') {
                braceCount++;
                foundStart = true;
              } else if (fileContent[i] === '}') {
                braceCount--;
                if (foundStart && braceCount === 0) {
                  functionEnd = i + 1;
                  break;
                }
              }
            }

            if (foundStart) {
              const functionText = fileContent.substring(actualIndex, functionEnd);
              console.log(`[WindsurfPatchService] 使用关键字搜索找到 handleAuthToken 函数（无async前缀），位置: ${actualIndex}, 长度: ${functionText.length}`);
              return { index: actualIndex, method: 'keyword', length: functionText.length, matchedText: functionText };
            }
          }
        }
      } else {
        const actualIndex = Math.max(0, minPos - 200) + asyncIndex;
        // 尝试找到函数的结束位置
        let braceCount = 0;
        let foundStart = false;
        let functionEnd = actualIndex;

        for (let i = actualIndex; i < Math.min(fileContent.length, actualIndex + 3000); i++) {
          if (fileContent[i] === '{') {
            braceCount++;
            foundStart = true;
          } else if (fileContent[i] === '}') {
            braceCount--;
            if (foundStart && braceCount === 0) {
              functionEnd = i + 1;
              break;
            }
          }
        }

        if (foundStart) {
          const functionText = fileContent.substring(actualIndex, functionEnd);
          console.log(`[WindsurfPatchService] 使用关键字搜索找到 handleAuthToken 函数，位置: ${actualIndex}, 长度: ${functionText.length}`);
          return { index: actualIndex, method: 'keyword', length: functionText.length, matchedText: functionText };
        }
      }
    }

    return null;
  }

  /**
   * 使用更灵活的方式查找命令注册位置
   */
  static findCommandRegistration(fileContent) {
    // 方法1: 精确匹配
    let index = fileContent.indexOf(this.ORIGINAL_COMMAND_REGISTRATION);
    if (index !== -1) {
      return { index, method: 'exact', length: this.ORIGINAL_COMMAND_REGISTRATION.length };
    }

    // 方法2: 使用正则表达式匹配关键部分
    const patterns = [
      // 匹配 A.subscriptions.push(...registerCommand(t.PROVIDE_AUTH_TOKEN_TO_AUTH_PROVIDER...))
      /A\.subscriptions\.push\s*\([^)]*registerCommand\s*\([^)]*PROVIDE_AUTH_TOKEN_TO_AUTH_PROVIDER[^)]*\)[^)]*\)/,
      // 更宽松的匹配
      /\.subscriptions\.push\s*\([^)]*registerCommand[^)]*PROVIDE_AUTH_TOKEN[^)]*\)/,
    ];

    for (let i = 0; i < patterns.length; i++) {
      const match = fileContent.match(patterns[i]);
      if (match) {
        const index = match.index;
        const matchedText = match[0];
        // 找到这个 push 调用的结束位置
        let parenCount = 0;
        let foundStart = false;
        let endPos = index;

        for (let j = index; j < Math.min(fileContent.length, index + 5000); j++) {
          if (fileContent[j] === '(') {
            parenCount++;
            foundStart = true;
          } else if (fileContent[j] === ')') {
            parenCount--;
            if (foundStart && parenCount === 0) {
              endPos = j + 1;
              break;
            }
          }
        }

        console.log(`[WindsurfPatchService] 使用模式 ${i + 1} 找到命令注册，位置: ${index}, 结束位置: ${endPos}`);
        return { index, method: `pattern${i + 1}`, length: endPos - index, matchedText: fileContent.substring(index, endPos) };
      }
    }

    // 方法3: 查找包含关键字符串的位置
    const keywords = ['subscriptions.push', 'registerCommand', 'PROVIDE_AUTH_TOKEN'];
    const keywordPositions = keywords.map(kw => fileContent.indexOf(kw)).filter(pos => pos !== -1);

    if (keywordPositions.length >= 2) {
      const minPos = Math.min(...keywordPositions);
      const maxPos = Math.max(...keywordPositions);

      // 向前查找 subscriptions.push 的开始
      let startPos = minPos;
      for (let i = minPos; i >= Math.max(0, minPos - 100); i--) {
        if (fileContent.substring(i, i + 20).includes('subscriptions.push')) {
          startPos = i;
          break;
        }
      }

      // 向后查找闭合括号
      let parenCount = 0;
      let foundStart = false;
      let endPos = maxPos;

      for (let i = startPos; i < Math.min(fileContent.length, startPos + 5000); i++) {
        if (fileContent[i] === '(') {
          parenCount++;
          foundStart = true;
        } else if (fileContent[i] === ')') {
          parenCount--;
          if (foundStart && parenCount === 0) {
            endPos = i + 1;
            break;
          }
        }
      }

      if (foundStart) {
        const matchedText = fileContent.substring(startPos, endPos);
        console.log(`[WindsurfPatchService] 使用关键字搜索找到命令注册，位置: ${startPos}, 长度: ${matchedText.length}`);
        return { index: startPos, method: 'keyword', length: matchedText.length, matchedText };
      }
    }

    return null;
  }

  /**
   * 分析 extension.js 文件的实际内容
   * 用于调试和了解文件结构
   */
  static analyzeExtensionFile() {
    try {
      const extensionPath = this.getExtensionPath();
      if (!extensionPath) {
        return {
          success: false,
          error: "Windsurf extension file not found"
        };
      }

      console.log(`[WindsurfPatchService] 分析文件: ${extensionPath}`);
      const fileContent = fs.readFileSync(extensionPath, 'utf-8');
      const fileSize = fileContent.length;

      console.log(`[WindsurfPatchService] 文件大小: ${fileSize} 字符`);

      // 搜索所有关键字符串
      const analysis = {
        extensionPath,
        fileSize,
        keywords: {}
      };

      const keywords = [
        'handleAuthToken',
        'registerUser',
        'secrets.store',
        'PROVIDE_AUTH_TOKEN',
        'subscriptions.push',
        'async handleAuthToken',
        'handleAuthToken(',
        'provideAuthToken',
        'sessionsSecretKey',
        'AuthMalformedLanguageServerResponseError'
      ];

      for (const keyword of keywords) {
        const index = fileContent.indexOf(keyword);
        if (index !== -1) {
          const count = (fileContent.match(new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
          analysis.keywords[keyword] = {
            found: true,
            count: count,
            firstIndex: index,
            context: fileContent.substring(Math.max(0, index - 200), Math.min(fileContent.length, index + 500))
          };
          console.log(`[WindsurfPatchService] ✓ "${keyword}": 找到 ${count} 次，首次位置: ${index}`);
        } else {
          analysis.keywords[keyword] = { found: false };
          console.log(`[WindsurfPatchService] ✗ "${keyword}": 未找到`);
        }
      }

      // 搜索所有 handleAuthToken 的位置
      const handleAuthTokenPositions = [];
      let searchIndex = 0;
      while (true) {
        const index = fileContent.indexOf('handleAuthToken', searchIndex);
        if (index === -1) break;

        const start = Math.max(0, index - 300);
        const end = Math.min(fileContent.length, index + 1000);
        const context = fileContent.substring(start, end);

        handleAuthTokenPositions.push({
          index: index,
          hasRegisterUser: context.includes('registerUser'),
          hasSecretsStore: context.includes('secrets.store'),
          hasApiKey: context.includes('apiKey'),
          context: context.substring(0, 600)
        });

        searchIndex = index + 1;
      }

      analysis.handleAuthTokenPositions = handleAuthTokenPositions;
      console.log(`[WindsurfPatchService] 找到 ${handleAuthTokenPositions.length} 个 handleAuthToken 位置`);

      // 如果找到，输出第一个的详细信息
      if (handleAuthTokenPositions.length > 0) {
        const first = handleAuthTokenPositions[0];
        console.log(`[WindsurfPatchService] 第一个 handleAuthToken 位置: ${first.index}`);
        console.log(`[WindsurfPatchService]   包含 registerUser: ${first.hasRegisterUser}`);
        console.log(`[WindsurfPatchService]   包含 secrets.store: ${first.hasSecretsStore}`);
        console.log(`[WindsurfPatchService]   包含 apiKey: ${first.hasApiKey}`);
        console.log(`[WindsurfPatchService]   上下文预览: ${first.context.substring(0, 400)}...`);
      }

      return {
        success: true,
        ...analysis
      };
    } catch (error) {
      console.error('[WindsurfPatchService] 分析文件失败:', error);
      return {
        success: false,
        error: error.message
      };
    }
  }

  /**
   * 获取调试信息（用于排查问题）
   */
  static getDebugInfo() {
    try {
      const extensionPath = this.getExtensionPath();
      if (!extensionPath) {
        return {
          success: false,
          error: "Windsurf extension file not found"
        };
      }

      const fileContent = fs.readFileSync(extensionPath, 'utf-8');
      const fileSize = fileContent.length;

      // 查找关键字符串
      const hasHandleAuthToken = fileContent.includes('handleAuthToken');
      const hasRegisterUser = fileContent.includes('registerUser');
      const hasSecretsStore = fileContent.includes('secrets.store');
      const hasProvideAuthToken = fileContent.includes('PROVIDE_AUTH_TOKEN');
      const hasSubscriptionsPush = fileContent.includes('subscriptions.push');

      // 尝试查找函数位置
      const handleAuthTokenResult = this.findHandleAuthTokenFunction(fileContent);
      const commandRegistrationResult = this.findCommandRegistration(fileContent);

      // 提取一些上下文用于调试
      let handleAuthTokenContext = '';
      if (hasHandleAuthToken) {
        const index = fileContent.indexOf('handleAuthToken');
        handleAuthTokenContext = fileContent.substring(
          Math.max(0, index - 100),
          Math.min(fileContent.length, index + 500)
        );
      }

      // 搜索所有可能的变体
      const allVariants = this.searchAllHandleAuthTokenVariants(fileContent);

      return {
        success: true,
        extensionPath,
        fileSize,
        hasHandleAuthToken,
        hasRegisterUser,
        hasSecretsStore,
        hasProvideAuthToken,
        hasSubscriptionsPush,
        handleAuthTokenFound: handleAuthTokenResult !== null,
        commandRegistrationFound: commandRegistrationResult !== null,
        handleAuthTokenContext: handleAuthTokenContext.substring(0, 1000), // 限制长度
        handleAuthTokenResult,
        commandRegistrationResult,
        allVariants: allVariants.map(v => ({
          index: v.index,
          length: v.length,
          hasRegisterUser: v.hasRegisterUser,
          hasSecretsStore: v.hasSecretsStore,
          hasApiKey: v.hasApiKey,
          context: v.context.substring(0, 200) // 限制长度
        }))
      };
    } catch (error) {
      return {
        success: false,
        error: error.message
      };
    }
  }
  /**
   * 简化版补丁应用（参考 seamless_switch.cjs）
   * 直接修改 _uriHandler.event 回调，不需要提取复杂变量名
   * 更稳定，兼容性更好
   */
  static async applySimplePatch() {
    console.log('[WindsurfPatchService] 开始应用简化版 URI 补丁...');

    try {
      if (!this.isInternalPatchAllowed()) {
        return {
          success: false,
          disabled: true,
          error: '已通过环境变量 XINGHUO_DISABLE_INTERNAL_WINDSURF_PATCHES=1 禁用 Windsurf 内部补丁。'
        };
      }

      const extensionPath = this.getExtensionPath();
      if (!extensionPath) {
        console.error('[WindsurfPatchService] Windsurf 安装未找到');
        return { success: false, error: "Windsurf installation not found" };
      }

      // 检查权限，不可写时先尝试自动获取写权限（L1 静默 chmod + L2 系统提权）
      const permissionCheck = this.checkWritePermission();
      if (!permissionCheck.hasPermission) {
        const ensured = await this.ensureWritePermission(extensionPath, '应用 Windsurf 无感切号补丁');
        if (!ensured.success) {
          return {
            success: false,
            error: permissionCheck.error,
            userCancelled: !!ensured.userCancelled
          };
        }
        console.log(`[WindsurfPatchService] ✓ 已自动获取写权限 (method=${ensured.method})`);
      }

      // 创建备份
      const backupResult = this.createBackup();
      if (!backupResult.success && !backupResult.skipped) {
        return { success: false, error: `备份失败: ${backupResult.error}` };
      }

      // 读取原始文件
      let content = fs.readFileSync(extensionPath, 'utf-8');

      const currentCheck = this.validateWindsurfAuthSurface(content);
      if (!currentCheck.ok) {
        const healRes = this.healBrokenExtension();
        return {
          success: false,
          error: `当前 Windsurf 认证文件异常，已优先尝试恢复，不继续打补丁: ${healRes.message || healRes.error || currentCheck.error}`
        };
      }

      const riskyMarkers = this.getRiskyPatchMarkers(content);
      if (riskyMarkers.length > 0) {
        console.log(`[WindsurfPatchService] 检测到旧补丁残留，先恢复干净备份: ${riskyMarkers.join(', ')}`);
        const restored = this.restoreCleanBackup();
        if (!restored.success) {
          return { success: false, error: `检测到旧补丁残留，但恢复干净备份失败: ${restored.error || '未知错误'}` };
        }
        content = fs.readFileSync(extensionPath, 'utf-8');
      }

      let newContent = content;
      const modifications = [];

      // 6.1 接管 URI 回调：fragment 里的 access_token 直接交给 handleAuthToken，绕开原生确认框。
      if (!newContent.includes(this.URI_PATCH_MARKER)) {
        // 放宽正则表达式，更强大和鲁棒的查找：匹配整个 _uriHandler.event 闭包开头
        const eventPattern = /(?:this\.)?_?[uU]riHandler\.event\(\s*(?:async\s+)?\(?\s*([A-Za-z0-9_$]+)\s*\)?\s*=>\s*\{/;
        const m = newContent.match(eventPattern);
        if (m && typeof m.index === 'number') {
          const argName = m[1];
          const injectCode = this.URI_PATCH_MARKER + `try{const t=new URLSearchParams(${argName}.fragment||${argName}.query||"").get("access_token");if(t){await this.handleAuthToken(t);return;}}catch(e){console.error("[Windsurf] URI Patch error:",e);}`;
          
          const insertIdx = m.index + m[0].length;
          const isAsync = m[0].includes('async');
          
          if (!isAsync) {
            const withAsyncStr = m[0].replace(/((?:this\.)?_?[uU]riHandler\.event\(\s*)/, '$1async ');
            newContent = newContent.slice(0, m.index) + withAsyncStr + injectCode + newContent.slice(insertIdx);
          } else {
            newContent = newContent.slice(0, insertIdx) + injectCode + newContent.slice(insertIdx);
          }
          
          modifications.push('OAuth 回调处理器(注入式)');
        } else {
          console.warn('[WindsurfPatchService] 未匹配到 _uriHandler.event，继续尝试只跳过确认框');
        }
      }

      // 6.2 跳过不同账号确认弹窗。
      const promptBypass = this._bypassDifferentAccountPrompt(newContent);
      newContent = promptBypass.content;
      if (promptBypass.changed) {
        modifications.push('跳过切号确认对话框');
      }

      // 6.3 移除 180 秒超时限制。
      const timeoutRemoved = this._removeLoginTimeout(newContent);
      newContent = timeoutRemoved.content;
      if (timeoutRemoved.changed) {
        modifications.push('移除登录超时限制');
      }

      if (modifications.length === 0) {
        if (newContent.includes(this.URI_PATCH_MARKER) || newContent.includes(this.DIFF_ACCOUNT_PROMPT_MARKER)) {
          console.log('[WindsurfPatchService] 补丁已应用');
          return { success: true, alreadyPatched: true };
        }
        return { success: false, error: '未找到可修改的无感切号锚点，当前 Windsurf 版本可能不兼容' };
      }

      // 写入修改后的文件：写前/写后校验，失败自动恢复干净备份。
      const writeRes = this.writeValidatedExtension(extensionPath, newContent, 'xinghuo-uri');
      if (!writeRes.success) {
        return { success: false, error: `URI 补丁写入被拦截: ${writeRes.error || '未知错误'}` };
      }
      console.log('[WindsurfPatchService] ✓ 文件写入成功');

      // 记录操作日志
      if (OperationLogger) {
        OperationLogger.success(OperationType.PATCH_APPLY, `URI 补丁应用成功`, { extensionPath });
      }

      return { success: true, modifications };

    } catch (error) {
      console.error('[WindsurfPatchService] URI 补丁应用失败:', error);
      if (OperationLogger) {
        OperationLogger.fail(OperationType.PATCH_APPLY, `URI 补丁应用失败: ${error.message}`);
      }
      return { success: false, error: error.message };
    }
  }

  /**
   * 应用补丁（改进版，支持多种匹配方式）
   */
  static async applyPatch() {
    console.log('[WindsurfPatchService] 重定向 applyPatch 到 applySimplePatch...');
    return this.applySimplePatch();
  }

  /**
   * 检查并应用补丁（如果需要）
   */
  static async checkAndApplyPatch() {
    console.log('[WindsurfPatchService] 开始检查并应用补丁流程...');

    try {
      if (!this.isInternalPatchAllowed()) {
        console.log('[WindsurfPatchService] 环境变量禁用了 Windsurf 内部补丁，跳过 checkAndApplyPatch');
        return {
          needsRestart: false,
          disabled: true,
          error: '已通过环境变量 XINGHUO_DISABLE_INTERNAL_WINDSURF_PATCHES=1 禁用 Windsurf 内部补丁。'
        };
      }

      // 1. 检查补丁是否已应用
      console.log('[WindsurfPatchService] 步骤1: 检查补丁是否已应用');
      if (await this.isPatchApplied()) {
        console.log('[WindsurfPatchService] 补丁已应用，无需重新应用');
        return {
          needsRestart: false
        };
      }

      console.log('[WindsurfPatchService] 补丁未应用，需要应用补丁');

      // 2. 检查权限
      console.log('[WindsurfPatchService] 步骤2: 检查权限');
      const permissionCheck = this.checkWritePermission();
      if (!permissionCheck.hasPermission) {
        console.error('[WindsurfPatchService] 权限检查失败');
        return {
          needsRestart: false,
          error: permissionCheck.error || "Insufficient permissions to apply patch. Please check file permissions."
        };
      }

      console.log('[WindsurfPatchService] 权限检查通过');

      // 3. 应用补丁
      console.log('[WindsurfPatchService] 步骤3: 应用补丁');
      const patchResult = await this.applyPatch();
      if (patchResult.success) {
        console.log('[WindsurfPatchService] 补丁应用成功，需要重启 Windsurf');
        return {
          needsRestart: true
        };
      } else {
        console.error('[WindsurfPatchService] 补丁应用失败');
        return {
          needsRestart: false,
          error: patchResult.error || "应用 Windsurf 补丁失败"
        };
      }

    } catch (error) {
      console.error('[WindsurfPatchService] 补丁检查/应用流程失败:', error);
      return {
        needsRestart: false,
        error: `补丁检查/应用失败: ${error instanceof Error ? error.message : '未知错误'}`
      };
    }
  }
}

// 导出模块
module.exports = WindsurfPatchService;

// 如果在浏览器环境中，也挂载到 window
if (typeof window !== 'undefined') {
  window.WindsurfPatchService = WindsurfPatchService;
}

// 星火无感换号v1.0.5
