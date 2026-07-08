/**
 * 服务器邮箱服务（Electron 原生版）
 * 使用 Electron 的 BrowserWindow + session + net 模块
 * 通过隐藏窗口完成 Cloudflare 验证，后续请求自动带 Cookie
 */

const { BrowserWindow, session, net } = require('electron');
const cheerio = require('cheerio');

const BASE_URL = 'https://smstome.com/temp-email';

class TempEmailService {
    constructor(logCallback = null) {
        this.email = null;
        this.emailId = null;
        this.csrfToken = null;
        this.log = typeof logCallback === 'function' ? logCallback : console.log;
        // 使用唯一的 session partition，避免与主进程冲突
        const uniqueId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        this.ses = session.fromPartition(`temp-email-${uniqueId}`);
        // 保持隐藏窗口引用，用于后续请求（解决 CSRF token 问题）
        this.tempWin = null;
    }

    /**
     * 获取服务器邮箱地址（双服务支持）
     * 优先使用 mail.tm，失败时降级到 tempmail.lol
     * @returns {Object} { email, emailId }
     */
    async getNewEmail() {
        // 1. 优先尝试 tempmail.lol
        try {
            this.log('正在获取服务器邮箱 (tempmail.lol)...');
            const res = await fetch('https://api.tempmail.lol/v2/inbox/create', {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
            });
            if (!res.ok) {
                const errorText = await res.text().catch(() => 'No response body');
                throw new Error(`HTTP ${res.status} - ${errorText}`);
            }
            const data = await res.json();
            this.email = data.address;
            this.emailId = data.token;
            this.emailServiceUsed = 'tempmail.lol';
            this.log(`已获取服务器邮箱: ${this.email}`);
            return { email: this.email, emailId: this.emailId };
        } catch (e) {
            this.log(`tempmail.lol 获取失败: ${e.message}，正在尝试备用方案...`);
        }

        // 2. 尝试 mail.gw (备用方案1)
        try {
            this.log('正在获取服务器邮箱 (mail.gw)...');
            const headers = { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
            const domRes = await fetch('https://api.mail.gw/domains', { headers });
            if (!domRes.ok) throw new Error(`获取域名失败: HTTP ${domRes.status}`);
            const domData = await domRes.json();
            const domain = domData['hydra:member'][0].domain;
            
            const address = `${Math.random().toString(36).substring(2, 10)}@${domain}`;
            const password = 'password123';
            
            const accRes = await fetch('https://api.mail.gw/accounts', {
                method: 'POST',
                headers,
                body: JSON.stringify({ address, password })
            });
            if (!accRes.ok) throw new Error(`创建账号失败: HTTP ${accRes.status}`);
            
            const tokenRes = await fetch('https://api.mail.gw/token', {
                method: 'POST',
                headers,
                body: JSON.stringify({ address, password })
            });
            if (!tokenRes.ok) throw new Error(`获取Token失败: HTTP ${tokenRes.status}`);
            const tokenData = await tokenRes.json();
            
            this.email = address;
            this.emailId = tokenData.token;
            this.emailServiceUsed = 'mail.gw';
            this.log(`已获取服务器邮箱: ${this.email}`);
            return { email: this.email, emailId: this.emailId };
        } catch (e) {
            this.log(`mail.gw 获取失败: ${e.message}，正在尝试备用方案...`);
        }

        // 3. 尝试 mail.tm (备用方案2)
        try {
            this.log('正在获取服务器邮箱 (mail.tm)...');
            const headers = { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
            const domRes = await fetch('https://api.mail.tm/domains', { headers });
            if (!domRes.ok) throw new Error(`获取域名失败: HTTP ${domRes.status}`);
            const domData = await domRes.json();
            const domain = domData['hydra:member'][0].domain;
            
            const address = `${Math.random().toString(36).substring(2, 10)}@${domain}`;
            const password = 'password123';
            
            const accRes = await fetch('https://api.mail.tm/accounts', {
                method: 'POST',
                headers,
                body: JSON.stringify({ address, password })
            });
            if (!accRes.ok) throw new Error(`创建账号失败: HTTP ${accRes.status}`);
            
            const tokenRes = await fetch('https://api.mail.tm/token', {
                method: 'POST',
                headers,
                body: JSON.stringify({ address, password })
            });
            if (!tokenRes.ok) throw new Error(`获取Token失败: HTTP ${tokenRes.status}`);
            const tokenData = await tokenRes.json();
            
            this.email = address;
            this.emailId = tokenData.token;
            this.emailServiceUsed = 'mail.tm';
            this.log(`已获取服务器邮箱: ${this.email}`);
            return { email: this.email, emailId: this.emailId };
        } catch (e) {
            this.log(`mail.tm 获取失败: ${e.message}`);
        }

        throw new Error('无法获取服务器邮箱信息');
    }

    /**
     * 获取邮件列表
     * @returns {Array} 邮件列表
     */
    async getMessages() {
        if (!this.emailId) {
            throw new Error('请先调用 getNewEmail()');
        }

        try {
            if (this.emailServiceUsed === 'mail.tm' || this.emailServiceUsed === 'mail.gw') {
                const apiBase = this.emailServiceUsed === 'mail.tm' ? 'https://api.mail.tm' : 'https://api.mail.gw';
                const headers = { 
                    'Content-Type': 'application/json', 
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    'Authorization': 'Bearer ' + this.emailId 
                };
                const msgRes = await fetch(`${apiBase}/messages`, { headers });
                if (!msgRes.ok) return [];
                const msgData = await msgRes.json();
                
                const messages = [];
                for (const msg of msgData['hydra:member'] || []) {
                    try {
                        // 获取邮件全文
                        const fullMsgRes = await fetch(apiBase + msg['@id'], { headers });
                        if (!fullMsgRes.ok) continue;
                        const fullMsg = await fullMsgRes.json();
                        messages.push({
                            id: fullMsg.id,
                            from: fullMsg.from.address,
                            from_email: fullMsg.from.address,
                            subject: fullMsg.subject,
                            body: fullMsg.text || fullMsg.html || fullMsg.intro || '',
                            content: fullMsg.text || fullMsg.html || fullMsg.intro || '',
                            date: fullMsg.createdAt
                        });
                    } catch (e) {
                        // 忽略单封邮件获取失败
                    }
                }
                return messages;
                
            } else if (this.emailServiceUsed === 'tempmail.lol') {
                const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };
                const msgRes = await fetch(`https://api.tempmail.lol/v2/inbox?token=${this.emailId}`, { headers });
                if (!msgRes.ok) return [];
                const msgData = await msgRes.json();
                
                const messages = [];
                for (const msg of msgData.emails || []) {
                    messages.push({
                        id: msg._id || Math.random().toString(),
                        from: msg.from,
                        from_email: msg.from,
                        subject: msg.subject,
                        body: msg.body || msg.html || '',
                        content: msg.body || msg.html || '',
                        date: msg.date
                    });
                }
                return messages;
            }
        } catch (e) {
            this.log(`获取邮件列表出错: ${e.message}`);
        }
        
        return [];
    }

    /**
     * 从邮件内容中解析验证码（参考 IMAP 邮箱验证码解析逻辑）
     * @param {Object} msg - 单封邮件对象
     * @returns {string|null} 验证码或 null
     */
    parseVerificationCode(msg) {
        if (!msg) return null;

        // 验证码匹配模式（与 IMAP 保持一致）
        const patterns = [
            /following\s+6\s+digit\s+code[^\d]+(\d{6})/i,
            /enter\s+the\s+following[^\d]+(\d{6})/i,
            /verification code[：:\s]+(\d{6})/i,
            /code is[：:\s]+(\d{6})/i,
            /your code[：:\s]+(\d{6})/i,
            /code[：:\s]+(\d{6})/i,
            /验证码[：:\s]*(\d{6})/
            // 注意：不再使用 /\b(\d{6})\b/ 这个通用模式，避免匹配到 CSS 颜色代码
        ];

        // 检查邮件主题
        const subject = msg.subject || '';

        // 优先从主题提取验证码（最快路径，与 IMAP 一致：主题格式 "123456 - ..."）
        const subjectMatch = subject.match(/^(\d{6})\s*-/);
        if (subjectMatch) {
            this.log(`[服务器邮箱] 成功从邮件主题提取验证码: ${subjectMatch[1]} `);
            return subjectMatch[1];
        }

        // 检查是否为 Windsurf 验证邮件
        // 支持多种字段名：from / from_email / from_name
        const subjectLower = subject.toLowerCase();
        const from = (msg.from || msg.from_email || msg.from_name || '').toLowerCase();
        const isWindsurfEmail =
            subjectLower.includes('windsurf') ||
            subjectLower.includes('verify') ||
            subjectLower.includes('verification') ||
            from.includes('windsurf') ||
            from.includes('codeium') ||
            from.includes('exafunction');

        if (!isWindsurfEmail) {
            this.log(`[服务器邮箱] 跳过非 Windsurf 邮件: ${subject} `);
            return null;
        }

        // 获取邮件正文
        // 支持多种字段名：body / content / text / message (服务器返回的是 message)
        const body = msg.body || msg.content || msg.text || msg.message || '';

        this.log(`[服务器邮箱] 邮件正文长度: ${body.length} 字符`);

        // 方案1: 先清理 HTML 标签再匹配（避免匹配到 CSS 颜色代码如 #000000）
        // 这是关键步骤！使用 [\s\S] 代替 . 来匹配跨行内容
        const cleanHtml = body
            .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')  // 移除 style 标签及内容（跨行）
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '') // 移除 script 标签及内容（跨行）
            .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, '')    // 移除 head 标签及内容（跨行）
            .replace(/<[^>]+>/g, ' ')                        // 移除所有 HTML 标签
            .replace(/&nbsp;/g, ' ')                     // 替换 HTML 空格实体
            .replace(/&#(\d+);/g, (match, dec) => String.fromCharCode(dec)) // 替换数字实体
            .replace(/\s+/g, ' ')                        // 合并多个空格
            .trim();

        this.log(`[服务器邮箱] 清理后文本长度: ${cleanHtml.length} 字符`);
        this.log(`[服务器邮箱] 清理后文本前200字符: ${cleanHtml.substring(0, 200)} `);

        // 从清理后的文本匹配验证码（使用精确模式）
        for (const pattern of patterns) {
            const match = cleanHtml.match(pattern);
            if (match) {
                this.log(`[服务器邮箱] 匹配到验证码: ${match[1]} (使用模式: ${pattern.source})`);
                return match[1];
            }
        }

        // 方案1.5: 精确模式未匹配，使用宽松模式（只在清理后的文本中使用，避免误匹配 CSS 颜色代码）
        // 清理后的文本已移除所有 style/script 标签，不会有 #000000 这样的颜色代码
        const looseMatch = cleanHtml.match(/\b(\d{6})\b/);
        if (looseMatch) {
            this.log(`[服务器邮箱] 使用宽松模式匹配到验证码: ${looseMatch[1]} `);
            return looseMatch[1];
        }

        // 方案2: 如果上面没找到，尝试从原始 HTML 中匹配（某些邮件验证码可能在特殊标签内）
        this.log(`[服务器邮箱] 清理后文本未找到验证码，尝试从原始 HTML 匹配...`);
        for (const pattern of patterns) {
            const match = body.match(pattern);
            if (match) {
                this.log(`[服务器邮箱] 从原始 HTML 匹配到验证码: ${match[1]} (使用模式: ${pattern.source})`);
                return match[1];
            }
        }

        this.log(`[服务器邮箱] 未能从邮件中提取验证码`);
        this.log(`[服务器邮箱] 清理后文本: ${cleanHtml.substring(0, 300)} `);
        return null;
    }

    /**
     * 等待并获取验证码（轮询模式）
     * @param {string} emailId - 未使用，保持接口兼容
     * @param {number} maxWaitTime - 最大等待时间（毫秒）
     * @param {number} pollInterval - 轮询间隔（毫秒）
     * @returns {string} 验证码
     */
    async waitForVerificationCode(emailId, maxWaitTime = 120000, pollInterval = 3000) {
        const startTime = Date.now();



        let lastRefreshTime = Date.now();
        const refreshInterval = 60000; // 每60秒刷新一次页面

        while (Date.now() - startTime < maxWaitTime) {
            try {
                // 定期刷新页面以获取新邮件
                if (Date.now() - lastRefreshTime > refreshInterval) {
                    if (this.tempWin && !this.tempWin.isDestroyed()) {
                        this.tempWin.reload();
                        await this._sleep(5000); // 等待页面加载
                        // 重新提取 emailId（可能会变化）
                        try {
                            const newHtml = await this.tempWin.webContents.executeJavaScript('document.documentElement.innerHTML');
                            this._extractEmailInfo(newHtml);
                        } catch (e) {
                            // 忽略提取失败
                        }
                    }
                    lastRefreshTime = Date.now();
                }

                const messages = await this.getMessages();
                const messageList = Array.isArray(messages) ? messages : (messages.data || messages.messages || []);

                if (messageList.length > 0) {

                    for (const msg of messageList) {
                        const code = this.parseVerificationCode(msg);
                        if (code) {
                            this.log(`验证码: ${code} `);
                            return code;
                        }
                    }
                }
            } catch (error) {
                // 忽略轮询错误
            }

            await this._sleep(pollInterval);
        }

        throw new Error(`获取验证码超时：在 ${maxWaitTime / 1000} 秒内未收到验证码邮件`);
    }

    /**
     * 关闭资源（包括隐藏窗口）
     */
    async close() {
        if (this.tempWin && !this.tempWin.isDestroyed()) {
            this.tempWin.close();
            this.tempWin = null;
        }
    }

    /**
     * 睡眠函数
     */
    _sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

module.exports = TempEmailService;
