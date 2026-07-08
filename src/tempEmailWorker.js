/**
 * 独立进程：服务器邮箱工作进程
 * 一次性完成：获取邮箱 -> 轮询邮件 -> 返回验证码
 * 保持进程开启直到获取到验证码
 */

const { app, BrowserWindow, session } = require('electron');
const cheerio = require('cheerio');

const BASE_URL = 'https://smstome.com/temp-email';

// 禁用 GPU 加速
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('ignore-certificate-errors');
app.commandLine.appendSwitch('ignore-ssl-errors');

// 随机 User-Agent
const userAgents = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
];
const randomUA = userAgents[Math.floor(Math.random() * userAgents.length)];

// 睡眠函数
function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

// 日志函数（输出到 stderr，主进程可以看到）
function log(msg) {
    console.error(`[Worker] ${msg}`);
}

// 从 HTML 提取邮箱信息
function extractEmailInfo(html) {
    const $ = cheerio.load(html);

    const email = $('#current-email').val();

    let emailId = null;
    $('script').each((i, script) => {
        const content = $(script).html() || '';
        if (content.includes('tempEmailData')) {
            const match = content.match(/currentEmailId:\s*["']([^"']+)["']/);
            if (match) {
                emailId = match[1].replace(/\\\//g, '/');
            }
        }
    });

    return { email, emailId };
}

// 从邮件内容中解析验证码
function parseVerificationCode(msg) {
    if (!msg) return null;

    const patterns = [
        /following\s+6\s+digit\s+code[^\d]+(\d{6})/i,
        /enter\s+the\s+following[^\d]+(\d{6})/i,
        /verification code[：:\s]+(\d{6})/i,
        /code is[：:\s]+(\d{6})/i,
        /your code[：:\s]+(\d{6})/i,
        /code[：:\s]+(\d{6})/i,
        /验证码[：:\s]*(\d{6})/
    ];

    const subject = msg.subject || '';

    // 优先从主题提取
    const subjectMatch = subject.match(/^(\d{6})\s*-/);
    if (subjectMatch) {
        log(`从邮件主题提取验证码: ${subjectMatch[1]}`);
        return subjectMatch[1];
    }

    // 检查是否为 Windsurf 邮件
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
        log(`跳过非 Windsurf 邮件: ${subject}`);
        return null;
    }

    const body = msg.body || msg.content || msg.text || msg.message || '';

    const cleanHtml = body
        .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&#(\d+);/g, (match, dec) => String.fromCharCode(dec))
        .replace(/\s+/g, ' ')
        .trim();

    for (const pattern of patterns) {
        const match = cleanHtml.match(pattern);
        if (match) {
            log(`匹配到验证码: ${match[1]}`);
            return match[1];
        }
    }

    const looseMatch = cleanHtml.match(/\b(\d{6})\b/);
    if (looseMatch) {
        log(`宽松模式匹配到验证码: ${looseMatch[1]}`);
        return looseMatch[1];
    }

    return null;
}

// 主函数：一次性完成所有操作
async function main() {
    const maxWaitTime = 180000; // 最大等待时间 3 分钟
    const pollInterval = 3000; // 轮询间隔 3 秒

    try {
        await app.whenReady();

        log('正在获取服务器邮箱...');

        const uniqueWorkerId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const ses = session.fromPartition(`temp-email-worker-${uniqueWorkerId}`);
        ses.setUserAgent(randomUA);

        const tempWin = new BrowserWindow({
            show: false,
            width: 800,
            height: 600,
            webPreferences: {
                session: ses,
                nodeIntegration: false,
                contextIsolation: true
            }
        });

        // 加载页面
        await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => {
                reject(new Error('页面加载超时'));
            }, 90000); // 90 秒超时

            tempWin.loadURL(`${BASE_URL}/`);

            tempWin.webContents.once('did-finish-load', async () => {
                await sleep(3000);

                // 循环检测 Cloudflare (最多 60 秒)
                let retries = 0;
                while (retries < 60) {
                    // 1. 优先检查是否已经成功（能获取到邮箱）
                    const emailValue = await tempWin.webContents.executeJavaScript(`
                        (function() {
                            const input = document.querySelector('#current-email');
                            return input ? input.value : null;
                        })()
                    `);

                    if (emailValue) {
                        break;
                    }

                    // 2. 检查是否还在验证中
                    const html = await tempWin.webContents.executeJavaScript('document.documentElement.innerHTML');
                    if (html.includes('cf-browser-verification') || html.includes('challenge-platform') || html.includes('Just a moment')) {
                        await sleep(1000); // 间隔改为 1 秒
                        retries++;
                    } else {
                        // 既没有 Cloudflare 也没有邮箱，可能还在加载，稍等一下再次检查
                        await sleep(1000);
                        retries++;
                    }
                }

                clearTimeout(timeout);
                resolve();
            });

            tempWin.webContents.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
                if (isMainFrame) {
                    clearTimeout(timeout);
                    reject(new Error(`页面加载失败: ${errorDescription}`));
                }
            });
        });

        // 提取邮箱信息
        const pageHtml = await tempWin.webContents.executeJavaScript('document.documentElement.innerHTML');
        let { email, emailId } = extractEmailInfo(pageHtml);

        if (!email || !emailId) {
            tempWin.close();
            throw new Error('无法提取邮箱信息');
        }

        log(`服务器邮箱: ${email}`);

        // 立即输出邮箱信息（主进程需要知道邮箱地址）
        console.log(JSON.stringify({ type: 'email', email, emailId }));

        // 暂停，等待主进程发送启动信号后再开始轮询邮件
        await new Promise((resolve) => {
            process.stdin.once('data', (data) => {
                resolve();
            });
            // 兜底：如果 60 秒内没收到信号，也自动开始轮询（防止主进程逻辑异常导致挂死）
            setTimeout(() => {
                resolve();
            }, 60000);
        });

        // 开始轮询邮件，直到获取到验证码
        log('等待验证码邮件...');
        const startTime = Date.now();
        let noEmailCount = 0;
        const refreshThreshold = 40; // 连续 40 次（约 120 秒）没收到邮件就刷新页面

        while (Date.now() - startTime < maxWaitTime) {
            try {
                // 发送请求获取邮件
                const messagesRaw = await tempWin.webContents.executeJavaScript(`
                    (async () => {
                        try {
                            const csrfToken = document.querySelector('meta[name="csrf-token"]')?.content || '';
                            const response = await fetch('/temp-email/messages', {
                                method: 'POST',
                                headers: {
                                    'Content-Type': 'application/x-www-form-urlencoded',
                                    'X-CSRF-TOKEN': csrfToken,
                                    'X-Requested-With': 'XMLHttpRequest'
                                },
                                body: 'email_id=' + encodeURIComponent('${emailId}')
                            });
                            const text = await response.text();
                            return JSON.stringify({
                                status: response.status,
                                statusText: response.statusText,
                                ok: response.ok,
                                body: text
                            });
                        } catch (e) {
                            return JSON.stringify({ error: e.message });
                        }
                    })()
                `);

                // 解析响应
                const responseData = JSON.parse(messagesRaw);

                if (responseData.error) {
                    await sleep(pollInterval);
                    continue;
                }

                if (!responseData.ok) {
                    await sleep(pollInterval);
                    continue;
                }

                // 解析邮件列表
                let messageList = [];
                try {
                    const parsed = JSON.parse(responseData.body);
                    if (Array.isArray(parsed)) {
                        messageList = parsed;
                    } else if (parsed.messages && Array.isArray(parsed.messages)) {
                        messageList = parsed.messages;
                    } else if (parsed.data && Array.isArray(parsed.data)) {
                        messageList = parsed.data;
                    }
                } catch (e) {
                    // 忽略解析错误
                }

                if (messageList.length > 0) {
                    noEmailCount = 0;
                    for (const msg of messageList) {
                        const code = parseVerificationCode(msg);
                        if (code) {
                            log(`验证码: ${code}`);
                            // 输出验证码
                            console.log(JSON.stringify({ type: 'code', code }));
                            tempWin.close();
                            app.quit();
                            return;
                        }
                    }
                } else {
                    noEmailCount++;
                    const elapsed = Math.floor((Date.now() - startTime) / 1000);
                    log(`等待邮件中... (${elapsed}秒)`);

                    if (noEmailCount >= refreshThreshold) {
                        noEmailCount = 0;
                        tempWin.reload();

                        await new Promise((resolve) => {
                            tempWin.webContents.once('did-finish-load', resolve);
                            setTimeout(resolve, 15000);
                        });

                        await sleep(3000);

                        // 循环检测 Cloudflare (最多 60 秒)
                        let retries = 0;
                        while (retries < 60) {
                            // 1. 优先检查是否已经成功（能获取到邮箱）
                            const emailValue = await tempWin.webContents.executeJavaScript(`
                                (function() {
                                    const input = document.querySelector('#current-email');
                                    return input ? input.value : null;
                                })()
                            `);

                            if (emailValue) {
                                break;
                            }

                            const html = await tempWin.webContents.executeJavaScript('document.documentElement.innerHTML');
                            if (html.includes('cf-browser-verification') || html.includes('challenge-platform') || html.includes('Just a moment')) {
                                await sleep(1000);
                                retries++;
                            } else {
                                await sleep(1000);
                                retries++;
                            }
                        }

                        const newPageHtml = await tempWin.webContents.executeJavaScript('document.documentElement.innerHTML');
                        try {
                            const newInfo = extractEmailInfo(newPageHtml);
                            if (newInfo.emailId) {
                                emailId = newInfo.emailId;
                            }
                        } catch (e) {
                            // 忽略提取失败
                        }
                    }
                }
            } catch (error) {
                // 忽略轮询错误
            }

            await sleep(pollInterval);
        }

        // 超时
        tempWin.close();
        console.log(JSON.stringify({ type: 'error', error: '获取验证码超时' }));
        app.quit();

    } catch (error) {
        console.log(JSON.stringify({ type: 'error', error: error.message }));
        app.quit();
    }
}

main();
