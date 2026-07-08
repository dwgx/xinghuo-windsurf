const fs = require("fs").promises;
class SQLiteHelper {
  static async getValue(arg1, arg2) {
    try {
      const readfileResult = await fs.readFile(arg1);
      const keyBuffer = Buffer.from(arg2, "utf8");
      const indexofResult = readfileResult.indexOf(keyBuffer);
      if (indexofResult === -1) {
        return null;
      }
      const v1 = indexofResult + keyBuffer.length;
      const minResult = Math.min(v1 + 10000, readfileResult.length);
      const searchBuffer = readfileResult.slice(v1, minResult);
      const tostringResult = searchBuffer.toString("utf8", 0, Math.min(5000, searchBuffer.length));
      const matchResult = tostringResult.match(/\{[^}]+\}/);
      if (matchResult) {
        try {
          return JSON.parse(matchResult[0]);
        } catch {
          return null;
        }
      }
      return null;
    } catch (error) {
      console.error("读取数据库失败:", error);
      return null;
    }
  }
  static async setValue(arg1, arg2, arg3) {
    try {
      const v1 = arg1 + ".backup." + Date.now();
      await fs.copyFile(arg1, v1);
      console.log("数据库已备份:", v1);
      const readfileResult = await fs.readFile(arg1);
      const v2 = typeof arg3 === "object" ? JSON.stringify(arg3) : arg3;
      const keyBuffer = Buffer.from(arg2, "utf8");
      const indexofResult = readfileResult.indexOf(keyBuffer);
      if (indexofResult === -1) {
        console.warn("Key 不存在，使用追加模式");
        const fromResult2 = Buffer.from("\n" + arg2 + "\n" + v2 + "\n", "utf8");
        const newBuffer = Buffer.concat([readfileResult, fromResult2]);
        await fs.writeFile(arg1, newBuffer);
        console.log("已追加数据: " + arg2);
        return true;
      }
      const v3 = indexofResult + keyBuffer.length;
      const minResult = Math.min(v3 + 10000, readfileResult.length);
      const searchBuffer = readfileResult.slice(v3, minResult);
      const tostringResult = searchBuffer.toString("utf8", 0, Math.min(5000, searchBuffer.length));
      const matchResult = tostringResult.match(/\{[^}]+\}/);
      if (matchResult) {
        const v12 = matchResult[0];
        const v22 = v3 + tostringResult.indexOf(v12);
        const oldValueBuffer = Buffer.from(v12, "utf8");
        const newValueBuffer = Buffer.from(v2, "utf8");
        const sliceResult = readfileResult.slice(0, v22);
        const sliceResult2 = readfileResult.slice(v22 + oldValueBuffer.length);
        let newBuffer;
        if (newValueBuffer.length <= oldValueBuffer.length) {
          const allocResult = Buffer.alloc(oldValueBuffer.length - newValueBuffer.length, 32);
          newBuffer = Buffer.concat([sliceResult, newValueBuffer, allocResult, sliceResult2]);
        } else {
          newBuffer = Buffer.concat([sliceResult, newValueBuffer, sliceResult2]);
        }
        await fs.writeFile(arg1, newBuffer);
        console.log("已更新数据: " + arg2);
        return true;
      }
      console.warn("未找到旧值，使用追加模式");
      const fromResult = Buffer.from("\n" + v2 + "\n", "utf8");
      const newBuffer = Buffer.concat([readfileResult, fromResult]);
      await fs.writeFile(arg1, newBuffer);
      return true;
    } catch (error) {
      console.error("更新数据库失败:", error);
      throw error;
    }
  }
}
module.exports = SQLiteHelper;