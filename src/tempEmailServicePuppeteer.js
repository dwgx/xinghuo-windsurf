/**
 * 服务器邮箱服务（双服务支持版）
 * 优先使用 priyo.email（HTTP API），失败时降级到 smstome.com（Puppeteer）
 */

const https = require('https');
const http = require('http');

// 服务器邮箱服务地址
const PRIYO_URL = 'https://priyo.email';
const SMSTOME_URL = 'https://smstome.com/temp-email';

/**
 * 服务器邮箱 HTTP 客户端（通过解析 priyo.email 网页获取邮箱）
 * 直接从 HTML 页面中提取邮箱地址和 cookies，无需 API Key
 */
class PriyoEmailClient {
    constructor(logCallback) {
        this.log = logCallback || console.log;
        this.email = null;
        this.cookies = ''; // 保存 cookies 用于后续请求
    }

    /**
     * HTTP GET 请求（支持 cookies）
     */
    _httpGet(url, cookies = '') {
        return new Promise((resolve, reject) => {
            const urlObj = new URL(url);
            const client = urlObj.protocol === 'https:' ? https : http;

            const options = {
                hostname: urlObj.hostname,
                path: urlObj.pathname + urlObj.search,
                method: 'GET',
                timeout: 30000,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.5',
                    'Accept-Encoding': 'identity',
                    'Connection': 'keep-alive'
                }
            };

            if (cookies) {
                options.headers['Cookie'] = cookies;
            }

            const req = client.request(options, (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    // 解析 cookies
                    const setCookies = res.headers['set-cookie'] || [];
                    const parsedCookies = setCookies.map(c => c.split(';')[0]).join('; ');
                    resolve({ status: res.statusCode, data, cookies: parsedCookies });
                });
            });

            req.on('error', reject);
            req.on('timeout', () => { req.destroy(); reject(new Error('请求超时')); });
            req.end();
        });
    }

    /**
     * 从 HTML 中提取邮箱地址
     */
    _extractEmailFromHtml(html) {
        // 方法1：从 JavaScript 变量中提取（最可靠）
        // 格式: const email = 'xxx@xxx.xxx';
        const jsEmailMatch = html.match(/const\s+email\s*=\s*['"]([^'"]+@[^'"]+)['"]/);
        if (jsEmailMatch) {
            return jsEmailMatch[1];
        }

        // 方法2：从 data-email 属性中提取
        const dataEmailMatch = html.match(/data-email=["']([^"']+@[^"']+)["']/);
        if (dataEmailMatch) {
            return dataEmailMatch[1];
        }

        // 方法3：从 input value 中提取
        const inputMatch = html.match(/<input[^>]*value=["']([^"']+@[^"']+)["'][^>]*>/);
        if (inputMatch) {
            return inputMatch[1];
        }

        // 方法4：从已知域名匹配
        const domains = ['@iplv.ovh', '@prettymail.click', '@priyo.email', '@idcreate.site', '@bdshar.com', '@itspid.com'];
        for (const domain of domains) {
            const regex = new RegExp(`([a-zA-Z0-9._%+-]+${domain.replace('.', '\\.')})`, 'i');
            const match = html.match(regex);
            if (match) {
                return match[1];
            }
        }

        return null;
    }

    /**
     * 获取新的服务器邮箱（通过解析网页）
     */
    async getNewEmail() {
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                // 静默请求，不输出日志

                // 直接访问 priyo.email 主页
                const response = await this._httpGet('https://priyo.email/');

                if (response.status !== 200) {
                    throw new Error(`HTTP ${response.status}`);
                }

                // 保存 cookies
                this.cookies = response.cookies;

                // 从 HTML 中提取邮箱
                const email = this._extractEmailFromHtml(response.data);

                if (email && email.includes('@')) {
                    this.email = email;
                    // 成功时在调用方输出
                    return { success: true, email: this.email };
                }

                throw new Error('无法从页面提取邮箱地址');
            } catch (e) {
                // 失败时静默重试
                if (attempt === 3) throw e;
                await new Promise(r => setTimeout(r, 1000));
            }
        }
        throw new Error('无法从 priyo.email 获取邮箱');
    }

    /**
     * 获取邮件列表（通过解析网页）
     */
    async getMessages() {
        if (!this.email) {
            throw new Error('请先调用 getNewEmail()');
        }

        try {
            // 使用保存的 cookies 刷新页面获取邮件
            const response = await this._httpGet('https://priyo.email/', this.cookies);

            if (response.status !== 200) {
                throw new Error(`HTTP ${response.status}`);
            }

            // 解析邮件列表
            const messages = this._parseMessagesFromHtml(response.data);
            return messages;
        } catch (e) {
            this.log(`获取邮件列表失败: ${e.message}`);
            return [];
        }
    }

    /**
     * 从 HTML 中解析邮件列表
     */
    _parseMessagesFromHtml(html) {
        const messages = [];

        // 尝试从 Livewire snapshot 中提取邮件
        const snapshotMatch = html.match(/wire:snapshot=["']([^"']+)["']/g);
        if (snapshotMatch) {
            for (const match of snapshotMatch) {
                try {
                    const encoded = match.replace(/wire:snapshot=["']/, '').replace(/["']$/, '');
                    const decoded = encoded
                        .replace(/&quot;/g, '"')
                        .replace(/&amp;/g, '&')
                        .replace(/&lt;/g, '<')
                        .replace(/&gt;/g, '>');

                    const snapshot = JSON.parse(decoded);

                    // 查找邮件数据
                    if (snapshot.data && snapshot.data.messages && Array.isArray(snapshot.data.messages)) {
                        for (const msg of snapshot.data.messages) {
                            messages.push({
                                id: msg.id || msg._id || '',
                                from: msg.from || msg.sender || msg.from_email || '',
                                from_email: msg.from || msg.sender || msg.from_email || '',
                                subject: msg.subject || '无主题',
                                body: msg.body || msg.text || msg.html || msg.content || '',
                                content: msg.body || msg.text || msg.html || msg.content || '',
                                date: msg.date || msg.created_at || ''
                            });
                        }
                    }
                } catch (e) {
                    // 解析失败，继续尝试下一个
                }
            }
        }

        // 如果没有从 snapshot 中找到，尝试从页面元素中提取
        if (messages.length === 0) {
            // 查找邮件列表元素
            const messageMatch = html.match(/<div[^>]*class="[^"]*message[^"]*"[^>]*>([\s\S]*?)<\/div>/gi);
            if (messageMatch) {
                messageMatch.forEach((m, index) => {
                    const subjectMatch = m.match(/subject[^>]*>([^<]+)</i);
                    const fromMatch = m.match(/from[^>]*>([^<]+)</i);
                    const bodyMatch = m.match(/body[^>]*>([\s\S]*?)</i);

                    messages.push({
                        id: `msg_${index}`,
                        from: fromMatch ? fromMatch[1].trim() : '',
                        from_email: fromMatch ? fromMatch[1].trim() : '',
                        subject: subjectMatch ? subjectMatch[1].trim() : '无主题',
                        body: bodyMatch ? bodyMatch[1].trim() : '',
                        content: bodyMatch ? bodyMatch[1].trim() : '',
                        date: ''
                    });
                });
            }
        }

        return messages;
    }
}

class TempEmailServicePuppeteer {
    constructor(page, logCallback = null) {
        this.page = page;
        this.email = null;
        this.emailId = null;
        this.log = typeof logCallback === 'function' ? logCallback : console.log;
        this.tempPage = null; // 保持标签页用于后续请求

        // HTTP 客户端（优先方案）
        this.priyoClient = null;
        this.usePriyo = false; // 标记当前使用的是哪个服务
    }

    /**
     * 睡眠函数
     */
    _sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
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
    * 从邮件内容中解析验证码
    * @param {Object} msg - 单封邮件对象
    * @returns {string|null} 验证码或 null
    */
    parseVerificationCode(msg) {
        if (!msg) return null;

        // 验证码匹配模式
        const patterns = [
            /following\s+6\s+digit\s+code[^\d]+(\d{6})/i,
            /enter\s+the\s+following[^\d]+(\d{6})/i,
            /verification code[：:\s]+(\d{6})/i,
            /code is[：:\s]+(\d{6})/i,
            /your code[：:\s]+(\d{6})/i,
            /code[：:\s]+(\d{6})/i,
            /验证码[：:\s]*(\d{6})/
        ];

        // 检查邮件主题
        const subject = msg.subject || '';

        // 优先从主题提取验证码
        const subjectMatch = subject.match(/^(\d{6})\s*-/);
        if (subjectMatch) {
            return subjectMatch[1];
        }

        // 检查是否为 Windsurf / Devin 验证邮件
        const subjectLower = subject.toLowerCase();
        const from = (msg.from || msg.from_email || msg.from_name || '').toLowerCase();
        const isVerificationEmail =
            subjectLower.includes('windsurf') ||
            subjectLower.includes('verify') ||
            subjectLower.includes('verification') ||
            subjectLower.includes('devin') ||
            subjectLower.includes('login code') ||
            from.includes('windsurf') ||
            from.includes('codeium') ||
            from.includes('exafunction') ||
            from.includes('devin');

        if (!isVerificationEmail) {
            this.log(`[服务器邮箱] 跳过无关邮件: ${subject}`);
            return null;
        }

        // 获取邮件正文
        const body = msg.body || msg.content || msg.text || msg.message || '';

        // 清理 HTML 标签
        const cleanHtml = body
            .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
            .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
            .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, '')
            .replace(/<[^>]+>/g, ' ')
            .replace(/&nbsp;/g, ' ')
            .replace(/&#(\d+);/g, (match, dec) => String.fromCharCode(dec))
            .replace(/\s+/g, ' ')
            .trim();

        // 匹配验证码
        for (const pattern of patterns) {
            const match = cleanHtml.match(pattern);
            if (match) {
                this.log(`[服务器邮箱] 匹配到验证码: ${match[1]}`);
                return match[1];
            }
        }

        // 宽松模式匹配
        const looseMatch = cleanHtml.match(/\b(\d{6})\b/);
        if (looseMatch) {
            this.log(`[服务器邮箱] 使用宽松模式匹配到验证码: ${looseMatch[1]}`);
            return looseMatch[1];
        }

        this.log(`[服务器邮箱] 未能从邮件中提取验证码`);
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

        while (Date.now() - startTime < maxWaitTime) {
            try {
                const messages = await this.getMessages();

                if (messages.length > 0) {
                    for (const msg of messages) {
                        const code = this.parseVerificationCode(msg);
                        if (code) {
                            this.log(`验证码: ${code}`);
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
     * 关闭资源（清理两种服务的资源）
     */
    async close() {
        // 清理 Puppeteer 标签页
        if (this.tempPage && !this.tempPage.isClosed()) {
            try { await this.tempPage.close(); } catch (e) { }
            this.tempPage = null;
        }

        // 清理 priyo 客户端（HTTP 客户端无需特殊清理，置空即可）
        this.priyoClient = null;
        this.usePriyo = false;
    }
}

module.exports = TempEmailServicePuppeteer;
