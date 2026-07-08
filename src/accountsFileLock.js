const {
  AsyncLocalStorage
} = require("async_hooks");
const lockStorage = new AsyncLocalStorage();
class AccountsFileLock {
  constructor() {
    this.queue = [];
    this.isLocked = false;
  }
  async acquire(arg1) {
    if (lockStorage.getStore() === true) {
      return await arg1();
    }
    return new Promise((arg12, arg2) => {
      const wrappedOperation = async () => {
        return await lockStorage.run(true, async () => {
          return await arg1();
        });
      };
      this.queue.push({
        operation: wrappedOperation,
        resolve: arg12,
        reject: arg2
      });
      this.processQueue();
    });
  }
  async processQueue() {
    if (this.isLocked || this.queue.length === 0) {
      return;
    }
    this.isLocked = true;
    const {
      operation: shiftResult,
      resolve: shiftResult2,
      reject: shiftResult3
    } = this.queue.shift();
    try {
      const shiftresultResult = await shiftResult();
      shiftResult2(shiftresultResult);
    } catch (error) {
      shiftResult3(error);
    } finally {
      this.isLocked = false;
      if (this.queue.length > 0) {
        setImmediate(() => this.processQueue());
      }
    }
  }
  getQueueLength() {
    return this.queue.length;
  }
  isFileLocked() {
    return this.isLocked;
  }
}
const accountsFileLock = new AccountsFileLock();
module.exports = accountsFileLock;