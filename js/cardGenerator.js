/**
 * 虚拟卡生成器 - 移植自 demo4 的 Python 算法
 * 用于生成符合 Luhn 校验的银行卡号、CVV 和有效期
 */
class CardGenerator {
    /**
     * 生成模式
     */
    static GenerationMode = {
        STANDARD: "standard",      // 标准模式: 1-5年随机
        TEMPLATE: "template",      // 模板模式: 固定2031年, 11-12月
        AGGRESSIVE: "aggressive"   // 激进模式: 1-10年随机
    };

    /**
     * 计算 Luhn 校验位
     * @param {string} partialNumber 不含校验位的卡号
     * @returns {number} 校验位 (0-9)
     */
    static calculateLuhn(partialNumber) {
        let digits = partialNumber.split('').map(Number);
        for (let i = digits.length - 1; i >= 0; i -= 2) {
            digits[i] *= 2;
            if (digits[i] > 9) digits[i] -= 9;
        }
        let total = digits.reduce((a, b) => a + b, 0);
        return (10 - (total % 10)) % 10;
    }

    /**
     * 生成完整的 16 位卡号
     * @param {string} bin 6位或8位 BIN 码
     * @returns {string} 16 位卡号
     */
    static generateCardNumber(bin) {
        // 宽松验证：提取纯数字，取前6-8位
        const digitsOnly = (bin || '').replace(/\D/g, '');
        const cleanBin = digitsOnly.length >= 8 ? digitsOnly.slice(0, 8) :
            digitsOnly.length >= 6 ? digitsOnly.slice(0, 6) : digitsOnly;

        if (cleanBin.length < 6) {
            throw new Error("卡头不足6位，请输入6-8位数字卡头");
        }

        const binLength = cleanBin.length;
        const accountLength = 15 - binLength;

        // 随机生成账号部分，确保账号第一位（BIN 之后的第一位）非零，增加真实感
        let account = (Math.floor(Math.random() * 9) + 1).toString();
        for (let i = 0; i < accountLength - 1; i++) {
            account += Math.floor(Math.random() * 10).toString();
        }

        const partialCard = cleanBin + account;
        const checkDigit = this.calculateLuhn(partialCard);

        return partialCard + checkDigit;
    }

    /**
     * 生成 CVV (纯随机模式，参考 demo4)
     * @returns {string} 3 位 CVV
     */
    static generateCVV() {
        return Math.floor(Math.random() * 1000).toString().padStart(3, '0');
    }

    /**
     * 生成有效期 (MM/YY)
     * @param {string} mode 生成模式
     * @returns {string} MM/YY 格式的有效期
     */
    static generateExpiryDate(mode = this.GenerationMode.TEMPLATE) {
        if (mode === this.GenerationMode.TEMPLATE) {
            // 模板模式: 固定 2031 年, 月份 11-12 (参考 demo4)
            const month = Math.random() > 0.5 ? 11 : 12;
            return month.toString().padStart(2, '0') + '/31';
        }

        const month = Math.floor(Math.random() * 12) + 1;
        const currentYear = new Date().getFullYear();
        let yearOffset = 5;

        if (mode === this.GenerationMode.AGGRESSIVE) {
            yearOffset = Math.floor(Math.random() * 10) + 1;
        } else {
            yearOffset = Math.floor(Math.random() * 5) + 1;
        }

        const expiryYear = (currentYear + yearOffset).toString().substring(2);
        return month.toString().padStart(2, '0') + '/' + expiryYear;
    }

    /**
     * 生成完整的虚拟卡信息
     * @param {string} bin BIN 码
     * @param {string} mode 生成模式
     * @returns {Object} 包含卡号、CVV、有效期的对象
     */
    static generateFullCard(bin, mode = this.GenerationMode.TEMPLATE) {
        const cardNumber = this.generateCardNumber(bin);
        return {
            cardNumber: cardNumber,
            cvv: this.generateCVV(),
            expiryDate: this.generateExpiryDate(mode),
            cardholderName: "VIRTUAL CARD USER"
        };
    }
}

// 导出到全局，方便 renderer.js 使用
window.CardGenerator = CardGenerator;
