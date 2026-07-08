const {
  spawn
} = require("child_process");
class TempEmailServiceIsolated {
  constructor(logCallback = null) {
    this.email = null;
    this.emailId = null;
    this.code = null;
    this.log = typeof logCallback === "function" ? logCallback : console.log;
    this.workerProcess = null;
    this.codePromiseResolve = null;
    this.codePromiseReject = null;
  }
  async getNewEmail() {
    this.log("正在获取服务器邮箱...");
    return new Promise((arg1, arg2) => {
      const path = require("path");
      const {
        app: app
      } = require("electron");
      const electronBin = process.execPath;
      const ispackaged = app.isPackaged;
      const v3 = ispackaged ? ["--temp-email-worker"] : [path.join(__dirname, ".."), "--temp-email-worker"];
      this.workerProcess = spawn(electronBin, v3, {
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env
        }
      });
      let v4 = false;
      this.workerProcess.stdout.on("data", arg12 => {
        const splitResult = arg12.toString().trim().split("\n");
        for (const v1 of splitResult) {
          if (!v1.trim()) {
            continue;
          }
          try {
            const parseResult = JSON.parse(v1);
            if (parseResult.type === "email") {
              this.email = parseResult.email;
              this.emailId = parseResult.emailId;
              this.log("服务器邮箱: " + this.email);
              v4 = true;
              arg1({
                email: this.email,
                emailId: this.emailId
              });
            } else if (parseResult.type === "code") {
              this.code = parseResult.code;
              this.log("验证码: " + this.code);
              if (this.codePromiseResolve) {
                this.codePromiseResolve(this.code);
              }
            } else if (parseResult.type === "error") {
              this.log("邮箱服务错误: " + parseResult.error);
              if (!v4) {
                arg2(new Error(parseResult.error));
              }
              if (this.codePromiseReject) {
                this.codePromiseReject(new Error(parseResult.error));
              }
            }
          } catch (err) {}
        }
      });
      this.workerProcess.stderr.on("data", arg12 => {});
      this.workerProcess.on("close", arg12 => {
        this.workerProcess = null;
        if (!v4) {
          arg2(new Error("子进程异常退出"));
        }
        if (this.codePromiseReject && !this.code) {
          this.codePromiseReject(new Error("子进程异常退出，未获取到验证码"));
        }
      });
      this.workerProcess.on("error", arg12 => {
        this.log("邮箱服务连接失败: " + arg12.message);
        if (!v4) {
          arg2(arg12);
        }
        if (this.codePromiseReject) {
          this.codePromiseReject(arg12);
        }
      });
      setTimeout(() => {
        if (!v4) {
          this.log("获取邮箱超时");
          if (this.workerProcess) {
            this.workerProcess.kill();
          }
          arg2(new Error("获取服务器邮箱超时"));
        }
      }, 90000);
    });
  }
  async waitForVerificationCode() {
    if (this.code) {
      return this.code;
    }
    this.log("正在解析验证码...");
    return new Promise((arg1, arg2) => {
      this.codePromiseResolve = arg1;
      this.codePromiseReject = arg2;
      setTimeout(() => {
        if (!this.code) {
          this.log("等待验证码超时");
          if (this.workerProcess) {
            this.workerProcess.kill();
          }
          arg2(new Error("获取验证码超时"));
        }
      }, 180000);
    });
  }
  startPolling() {
    if (this.workerProcess && this.workerProcess.stdin) {
      this.workerProcess.stdin.write("start\n");
    } else {
      this.log("警告：邮箱服务未就绪");
    }
  }
  async close() {
    if (this.workerProcess) {
      this.workerProcess.kill();
      this.workerProcess = null;
    }
  }
}
module.exports = TempEmailServiceIsolated;