const Imap = require("imap");
const {
  simpleParser
} = require("mailparser");
class EmailReceiver {
  constructor(arg1, logCallback = null) {
    this.config = arg1;
    this.log = typeof logCallback === "function" ? logCallback : console.log;
    this.config.host = "imap.qq.com";
    this.config.port = 993;
  }
  async getMailboxList(arg1) {
    return new Promise(arg12 => {
      arg1.getBoxes((arg13, arg2) => {
        if (arg13) {
          this.log("获取邮箱列表失败: " + arg13.message);
          arg12([]);
          return;
        }
        const arr = [];
        const v3 = (arg14, arg22 = "") => {
          for (const v1 in arg14) {
            const v12 = arg22 ? "" + arg22 + (arg14[v1].delimiter || "/") + v1 : v1;
            arr.push(v12);
            if (arg14[v1].children) {
              v3(arg14[v1].children, v12);
            }
          }
        };
        v3(arg2);
        arg12(arr);
      });
    });
  }
  async getVerificationCode(arg1, arg2 = 120000) {
    return new Promise((arg12, arg22) => {
      const nowResult = Date.now();
      this.log("开始通过 IMAP 获取验证码，目标邮箱: " + arg1);
      this.log("IMAP 服务器: " + this.config.host + ":" + this.config.port + " (仅支持 QQ 邮箱)");
      const imap = new Imap({
        user: this.config.user,
        password: this.config.password,
        host: this.config.host,
        port: this.config.port || 993,
        tls: true,
        tlsOptions: {
          rejectUnauthorized: false
        },
        connTimeout: 120000,
        authTimeout: 120000,
        keepalive: {
          interval: 10000,
          idleInterval: 300000,
          forceNoop: true
        }
      });
      let v3;
      let v4 = false;
      let v5 = null;
      let v6 = false;
      const processedEmails = new Set();
      const v7 = () => {
        if (v3) {
          clearInterval(v3);
          v3 = null;
        }
        if (imap.state !== "disconnected") {
          try {
            imap.end();
          } catch (err) {}
        }
      };
      const processEmail = async (arg13, arg23) => {
        if (v4 || processedEmails.has(arg23)) {
          return false;
        }
        processedEmails.add(arg23);
        const v32 = arg14 => {
          if (!arg14 || arg14.length !== 6) {
            return false;
          }
          if (/^\d{6}$/.test(arg14)) {
            return true;
          }
          const arr2 = ["expire", "update", "delete", "create", "change", "please", "before", "verify", "access", "secure", "submit", "cancel", "return", "follow", "manage"];
          if (arr2.includes(arg14.toLowerCase())) {
            return false;
          }
          return true;
        };
        const v42 = arg13.subject || "";
        const v52 = arg13.from?.text || "";
        const v62 = arg13.to?.text || "";
        const v72 = arg13.date || new Date();
        this.log("邮件 #" + arg23 + " - 主题: " + v42 + ", 发件人: " + v52 + ", 时间: " + v72);
        const v82 = Date.now() - new Date(v72).getTime();
        const num = 300000;
        if (v82 > num) {
          this.log("邮件过旧（" + Math.floor(v82 / 1000) + "秒前），跳过");
          return false;
        }
        const tolowercaseResult = v42.toLowerCase();
        const tolowercaseResult2 = v52.toLowerCase();
        const v92 = tolowercaseResult.includes("windsurf") || tolowercaseResult.includes("devin") || tolowercaseResult.includes("verify") || tolowercaseResult.includes("verification") || tolowercaseResult2.includes("windsurf") || tolowercaseResult2.includes("devin") || tolowercaseResult2.includes("codeium") || tolowercaseResult2.includes("exafunction") || tolowercaseResult2.includes("auth0");
        if (!v92) {
          this.log("不是 Windsurf 验证邮件，跳过");
          return false;
        }
        const arr = [/login\s+code\s+is[：:\s]*(\d{6})/i, /following\s+6\s+digit\s+code[^\d]+(\d{6})/i, /enter\s+the\s+following[^\d]+(\d{6})/i, /verification\s+code[：:\s]+(\d{6})/i, /code\s+is[：:\s]*(\d{6})/i, /your\s+code[：:\s]*(\d{6})/i, /code[：:\s]+(\d{6})/i, /验证码[：:\s]*(\d{6})/, /\b(\d{6})\b/];
        const matchResult = v42.match(/^(\d{6})\s*-/);
        if (matchResult) {
          v7();
          if (!v4) {
            v4 = true;
            this.log("成功从邮件主题提取验证码: " + matchResult[1]);
            arg12(matchResult[1]);
          }
          return true;
        }
        this.log("主题中未找到验证码，开始从邮件内容提取");
        if (arg13.text) {
          const tolowercaseResult3 = arg13.text.toLowerCase();
          const v1 = arg1.split("@")[0];
          const v2 = v62.includes(arg1) || tolowercaseResult3.includes(arg1.toLowerCase()) || tolowercaseResult3.includes(v1.toLowerCase());
          if (!v2) {
            this.log("收件人不匹配（text），目标: " + arg1);
            return false;
          }
          this.log("从纯文本内容提取验证码");
          for (const v12 of arr) {
            const matchResult2 = arg13.text.match(v12);
            if (matchResult2 && v32(matchResult2[1])) {
              v7();
              if (!v4) {
                v4 = true;
                this.log("成功从纯文本提取验证码: " + matchResult2[1]);
                arg12(matchResult2[1]);
              }
              return true;
            }
          }
        }
        if (arg13.html) {
          this.log("纯文本未找到，尝试从HTML原文提取");
          const tolowercaseResult3 = arg13.html.toLowerCase();
          const v1 = arg1.split("@")[0];
          const v2 = v62.includes(arg1) || tolowercaseResult3.includes(arg1.toLowerCase()) || tolowercaseResult3.includes(v1.toLowerCase());
          if (!v2) {
            this.log("收件人不匹配（html），目标: " + arg1);
            return false;
          }
          for (const v12 of arr) {
            const matchResult2 = arg13.html.match(v12);
            if (matchResult2 && v32(matchResult2[1])) {
              v7();
              if (!v4) {
                v4 = true;
                this.log("成功从HTML原文提取验证码: " + matchResult2[1]);
                arg12(matchResult2[1]);
              }
              return true;
            }
          }
          this.log("HTML原文未找到，进行轻量级清理后重试");
          const trimResult = arg13.html.replace(/<style[^>]*>.*?<\/style>/gi, "").replace(/<script[^>]*>.*?<\/script>/gi, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (arg14, arg24) => String.fromCharCode(arg24)).replace(/\s+/g, " ").trim();
          for (const v12 of arr) {
            const matchResult2 = trimResult.match(v12);
            if (matchResult2 && v32(matchResult2[1])) {
              v7();
              if (!v4) {
                v4 = true;
                this.log("成功从清理后的HTML提取验证码: " + matchResult2[1]);
                arg12(matchResult2[1]);
              }
              return true;
            }
          }
        }
        this.log("未能从邮件中提取验证码");
        return false;
      };
      const v8 = async () => {
        if (v4 || v6) {
          return;
        }
        this.log("收件箱未找到验证码，尝试检查垃圾箱...");
        v6 = true;
        try {
          const getmailboxlistResult = await this.getMailboxList(imap);
          this.log("可用邮箱: " + getmailboxlistResult.join(", "));
          const arr = ["Junk", "Spam", "Deleted Messages", "Trash", "Bulk Mail", "[Gmail]/Spam", "INBOX.Junk", "INBOX.Spam"];
          let v1 = null;
          for (const v12 of getmailboxlistResult) {
            const tolowercaseResult = v12.toLowerCase();
            if (arr.some(arg13 => tolowercaseResult.includes(arg13.toLowerCase()))) {
              v1 = v12;
              break;
            }
          }
          if (!v1) {
            this.log("未找到垃圾箱，继续等待收件箱...");
            return;
          }
          this.log("找到垃圾箱: " + v1);
          imap.closeBox(arg13 => {
            if (arg13) {
              this.log("关闭收件箱失败: " + arg13.message);
            }
            imap.openBox(v1, false, (arg14, arg23) => {
              if (arg14) {
                this.log("打开垃圾箱失败: " + arg14.message);
                return;
              }
              v5 = v1;
              this.log("已切换到垃圾箱: " + v1);
              v9();
            });
          });
        } catch (error) {
          this.log("切换垃圾箱失败: " + error.message);
        }
      };
      const v9 = () => {
        if (v4) {
          return;
        }
        if (Date.now() - nowResult > arg2) {
          v7();
          if (!v4) {
            v4 = true;
            const str = "获取验证码超时：在指定时间内未找到有效验证码邮件";
            this.log(str);
            arg22(new Error(str));
          }
          return;
        }
        if (!v5) {
          this.log("等待邮箱打开...");
          return;
        }
        const date = new Date();
        date.setHours(0, 0, 0, 0);
        const arr = [["SINCE", date]];
        imap.search(arr, (arg13, arg23) => {
          if (arg13) {
            this.log("搜索邮件失败: " + arg13.message);
            return;
          }
          if (!arg23 || arg23.length === 0) {
            if (v5 === "INBOX" && !v6) {
              const v1 = Date.now() - nowResult;
              if (v1 > 30000) {
                v8();
              }
            }
            return;
          }
          const filterResult = arg23.filter(arg14 => !processedEmails.has(arg14));
          if (filterResult.length === 0) {
            if (v5 === "INBOX" && !v6) {
              const v1 = Date.now() - nowResult;
              if (v1 > 30000) {
                v8();
              }
            }
            return;
          }
          this.log("发现 " + filterResult.length + " 封新邮件，开始检查...(" + v5 + ")");
          const sliceResult = filterResult.sort((arg14, arg24) => arg24 - arg14).slice(0, 10);
          let obj = {
            total: sliceResult.length,
            tooOld: 0,
            notWindsurf: 0,
            recipientMismatch: 0,
            matched: 0
          };
          const fetchResult = imap.fetch(sliceResult, {
            bodies: ["HEADER.FIELDS (FROM TO SUBJECT DATE)"],
            struct: false,
            markSeen: false
          });
          fetchResult.on("message", (arg14, arg24) => {
            let v32 = null;
            let v42 = false;
            arg14.on("attributes", arg15 => {
              v32 = arg15.uid;
            });
            arg14.on("body", (arg15, info) => {
              simpleParser(arg15, async (arg16, arg25) => {
                if (arg16 || !v32 || v4) {
                  return;
                }
                const v33 = arg25.subject || "";
                const v43 = arg25.from?.text || "";
                const v52 = arg25.to?.text || "";
                const v62 = arg25.date || new Date();
                const v72 = Date.now() - new Date(v62).getTime();
                if (v72 > 300000) {
                  obj.tooOld++;
                  processedEmails.add(v32);
                  return;
                }
                const tolowercaseResult = v33.toLowerCase();
                const tolowercaseResult2 = v43.toLowerCase();
                const v82 = tolowercaseResult.includes("windsurf") || tolowercaseResult.includes("devin") || tolowercaseResult.includes("verify") || tolowercaseResult.includes("verification") || tolowercaseResult2.includes("windsurf") || tolowercaseResult2.includes("devin") || tolowercaseResult2.includes("codeium") || tolowercaseResult2.includes("exafunction") || tolowercaseResult2.includes("auth0");
                if (!v82) {
                  obj.notWindsurf++;
                  processedEmails.add(v32);
                  return;
                }
                this.log("邮件 #" + v32 + " - 主题: " + v33 + ", 收件人: " + v52);
                const v92 = arg1.split("@")[0];
                const v10 = v52.toLowerCase().includes(arg1.toLowerCase()) || v52.toLowerCase().includes(v92.toLowerCase());
                if (!v10) {
                  this.log("收件人不完全匹配，目标: " + arg1 + "，但仍尝试提取（可能是转发邮件）");
                }
                obj.matched++;
                this.log("收件人匹配，目标邮箱: " + arg1);
                const matchResult = v33.match(/^(\d{6})\s*-/);
                if (matchResult) {
                  processedEmails.add(v32);
                  v7();
                  if (!v4) {
                    v4 = true;
                    this.log("成功从邮件主题提取验证码: " + matchResult[1]);
                    arg12(matchResult[1]);
                  }
                  return;
                }
                this.log("主题无验证码，获取完整邮件...");
                v42 = true;
                const fetchResult2 = imap.fetch([v32], {
                  bodies: "",
                  markSeen: false
                });
                fetchResult2.on("message", arg17 => {
                  arg17.on("body", arg18 => {
                    simpleParser(arg18, async (arg19, arg26) => {
                      if (arg19 || v4) {
                        return;
                      }
                      await processEmail(arg26, v32);
                    });
                  });
                });
                fetchResult2.once("error", arg17 => {
                  this.log("获取完整邮件失败: " + arg17.message);
                  processedEmails.add(v32);
                });
              });
            });
          });
          fetchResult.once("error", arg14 => {
            this.log("获取邮件内容失败: " + arg14.message);
          });
          fetchResult.once("end", () => {
            if (obj.tooOld > 0 || obj.notWindsurf > 0) {
              this.log("本批 " + obj.total + " 封: " + obj.tooOld + " 封过旧, " + obj.notWindsurf + " 封非Windsurf, " + obj.recipientMismatch + " 封收件人不匹配, " + obj.matched + " 封匹配");
            }
          });
        });
      };
      imap.once("ready", () => {
        this.log("IMAP 连接成功");
        imap.openBox("INBOX", false, (arg13, arg23) => {
          if (arg13) {
            v7();
            if (!v4) {
              v4 = true;
              arg22(new Error("打开邮箱失败: " + arg13.message));
            }
            return;
          }
          v5 = "INBOX";
          this.log("收件箱已打开，开始监听验证码邮件...");
          this.log("目标邮箱: " + arg1);
          this.log("最大等待时间: " + arg2 / 1000 + " 秒");
          this.log("提示: 如果收件箱30秒内未找到，将自动检查垃圾箱");
          v9();
          v3 = setInterval(v9, 2000);
        });
      });
      imap.once("error", arg13 => {
        v7();
        if (!v4) {
          v4 = true;
          const v1 = "IMAP 连接失败：" + arg13.message + "（请检查 QQ 邮箱 IMAP 是否开启、账号/授权码是否正确）";
          this.log(v1);
          arg22(new Error(v1));
        }
      });
      imap.once("end", () => {
        v7();
        this.log("IMAP 连接已关闭");
      });
      imap.connect();
    });
  }
  async testConnection() {
    return new Promise((arg1, arg2) => {
      const imap = new Imap({
        user: this.config.user,
        password: this.config.password,
        host: this.config.host,
        port: this.config.port || 993,
        tls: true,
        tlsOptions: {
          rejectUnauthorized: false
        }
      });
      imap.once("ready", () => {
        imap.end();
        arg1({
          success: true,
          message: "IMAP连接成功"
        });
      });
      imap.once("error", arg12 => {
        arg2({
          success: false,
          message: "IMAP连接失败: " + arg12.message
        });
      });
      imap.connect();
    });
  }
}
module.exports = EmailReceiver;