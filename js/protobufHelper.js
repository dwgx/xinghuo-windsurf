function encodeProtobufString(arg1, fieldNumber = 1) {
  if (!arg1) {
    return Buffer.alloc(0);
  }
  const fromResult = Buffer.from(arg1, "utf8");
  const length = fromResult.length;
  const v2 = fieldNumber << 3 | 2;
  const arr = [v2];
  let v3 = length;
  while (v3 > 127) {
    arr.push(v3 & 127 | 128);
    v3 >>= 7;
  }
  arr.push(v3 & 127);
  return Buffer.concat([Buffer.from(arr), fromResult]);
}
function decodeProtobufString(arg1, arg2 = 1) {
  if (!arg1 || arg1.length < 2) {
    return null;
  }
  let pos = 0;
  if (arg1.length >= 5 && arg1[0] === 0) {
    pos = 5;
  }
  while (pos < arg1.length) {
    const v1 = arg1[pos++];
    const v2 = v1 & 7;
    const fieldNumber = v1 >> 3;
    if (v2 === 2) {
      let num = 0;
      let num2 = 0;
      while (pos < arg1.length) {
        const v12 = arg1[pos++];
        num |= (v12 & 127) << num2;
        if ((v12 & 128) === 0) {
          break;
        }
        num2 += 7;
      }
      if (pos + num <= arg1.length) {
        if (fieldNumber === arg2) {
          return arg1.slice(pos, pos + num).toString("utf8");
        }
        pos += num;
      } else {
        break;
      }
    } else if (v2 === 0) {
      while (pos < arg1.length) {
        if ((arg1[pos++] & 128) === 0) {
          break;
        }
      }
    } else {
      break;
    }
  }
  return null;
}
function decodeProtobufStringByField(arg1, arg2) {
  if (!arg1 || !Buffer.isBuffer(arg1) || arg1.length < 2) {
    return null;
  }
  let pos = 0;
  while (pos < arg1.length) {
    let num = 0;
    let num2 = 0;
    let v1 = false;
    while (pos < arg1.length) {
      const v12 = arg1[pos++];
      num |= (v12 & 127) << num2;
      if ((v12 & 128) === 0) {
        v1 = true;
        break;
      }
      num2 += 7;
      if (num2 > 28) {
        v1 = false;
        break;
      }
    }
    if (!v1) {
      break;
    }
    const v2 = num & 7;
    const fieldNumber = num >>> 3;
    if (v2 === 2) {
      let num3 = 0;
      let num4 = 0;
      let v12 = false;
      while (pos < arg1.length) {
        const v13 = arg1[pos++];
        num3 |= (v13 & 127) << num4;
        if ((v13 & 128) === 0) {
          v12 = true;
          break;
        }
        num4 += 7;
        if (num4 > 28) {
          v12 = false;
          break;
        }
      }
      if (!v12) {
        break;
      }
      if (num3 < 0 || num3 > 1048576) {
        break;
      }
      if (pos + num3 > arg1.length) {
        break;
      }
      if (fieldNumber === arg2) {
        return arg1.slice(pos, pos + num3).toString("utf8");
      }
      pos += num3;
    } else if (v2 === 0) {
      while (pos < arg1.length && arg1[pos++] & 128);
    } else if (v2 === 1) {
      pos += 8;
      if (pos > arg1.length) {
        break;
      }
    } else if (v2 === 5) {
      pos += 4;
      if (pos > arg1.length) {
        break;
      }
    } else {
      break;
    }
  }
  return null;
}
function decodeCheckUserLoginMethod(arg1) {
  const obj = {
    redirectUrl: "",
    disallowEnterpriseUserLogin: false,
    userExists: false,
    isMigrated: false,
    hasPassword: false
  };
  if (!arg1 || arg1.length < 2) {
    return obj;
  }
  let pos = 0;
  if (arg1.length >= 5 && arg1[0] === 0) {
    pos = 5;
  }
  while (pos < arg1.length) {
    if (pos >= arg1.length) {
      break;
    }
    const v1 = arg1[pos++];
    const v2 = v1 & 7;
    const fieldNumber = v1 >> 3;
    if (v2 === 2) {
      let num = 0;
      let num2 = 0;
      while (pos < arg1.length) {
        const v12 = arg1[pos++];
        num |= (v12 & 127) << num2;
        if ((v12 & 128) === 0) {
          break;
        }
        num2 += 7;
      }
      if (pos + num <= arg1.length) {
        const tostringResult = arg1.slice(pos, pos + num).toString("utf8");
        if (fieldNumber === 1) {
          obj.redirectUrl = tostringResult;
        }
        pos += num;
      } else {
        break;
      }
    } else if (v2 === 0) {
      let num = 0;
      let num2 = 0;
      while (pos < arg1.length) {
        const v12 = arg1[pos++];
        num |= (v12 & 127) << num2;
        if ((v12 & 128) === 0) {
          break;
        }
        num2 += 7;
      }
      switch (fieldNumber) {
        case 2:
          obj.disallowEnterpriseUserLogin = num !== 0;
          break;
        case 3:
          obj.userExists = num !== 0;
          break;
        case 4:
          obj.isMigrated = num !== 0;
          break;
        case 5:
          obj.hasPassword = num !== 0;
          break;
      }
    } else {
      break;
    }
  }
  return obj;
}
function extractSubMessageBytes(arg1, arg2) {
  if (!arg1 || !Buffer.isBuffer(arg1) || arg1.length < 2) {
    return null;
  }
  let pos = 0;
  while (pos < arg1.length) {
    let num = 0;
    let num2 = 0;
    let v1 = false;
    while (pos < arg1.length) {
      const v12 = arg1[pos++];
      num |= (v12 & 127) << num2;
      if ((v12 & 128) === 0) {
        v1 = true;
        break;
      }
      num2 += 7;
      if (num2 > 28) {
        v1 = false;
        break;
      }
    }
    if (!v1) {
      break;
    }
    const v2 = num & 7;
    const fieldNumber = num >>> 3;
    if (v2 === 2) {
      let num3 = 0;
      let num4 = 0;
      let v12 = false;
      while (pos < arg1.length) {
        const v13 = arg1[pos++];
        num3 |= (v13 & 127) << num4;
        if ((v13 & 128) === 0) {
          v12 = true;
          break;
        }
        num4 += 7;
        if (num4 > 28) {
          v12 = false;
          break;
        }
      }
      if (!v12) {
        break;
      }
      if (num3 < 0 || num3 > 16777216) {
        break;
      }
      if (pos + num3 > arg1.length) {
        break;
      }
      if (fieldNumber === arg2) {
        return arg1.slice(pos, pos + num3);
      }
      pos += num3;
    } else if (v2 === 0) {
      while (pos < arg1.length && arg1[pos++] & 128);
    } else if (v2 === 1) {
      pos += 8;
      if (pos > arg1.length) {
        break;
      }
    } else if (v2 === 5) {
      pos += 4;
      if (pos > arg1.length) {
        break;
      }
    } else {
      break;
    }
  }
  return null;
}
function decodeIsEligibleStrict(arg1) {
  if (!arg1 || !Buffer.isBuffer(arg1) || arg1.length < 1) {
    return null;
  }
  let pos = 0;
  if (arg1.length >= 5 && arg1[0] === 0) {
    pos = 5;
  }
  while (pos < arg1.length) {
    let num = 0;
    let num2 = 0;
    let v1 = false;
    while (pos < arg1.length) {
      const v12 = arg1[pos++];
      num |= (v12 & 127) << num2;
      if ((v12 & 128) === 0) {
        v1 = true;
        break;
      }
      num2 += 7;
      if (num2 > 28) {
        v1 = false;
        break;
      }
    }
    if (!v1) {
      return null;
    }
    const v2 = num & 7;
    const fieldNumber = num >>> 3;
    if (fieldNumber === 1 && v2 === 0) {
      let num3 = 0;
      let num4 = 0;
      let v12 = false;
      while (pos < arg1.length) {
        const v13 = arg1[pos++];
        num3 |= (v13 & 127) << num4;
        if ((v13 & 128) === 0) {
          v12 = true;
          break;
        }
        num4 += 7;
        if (num4 > 28) {
          v12 = false;
          break;
        }
      }
      if (!v12) {
        return null;
      }
      if (num3 === 0) {
        return false;
      }
      if (num3 === 1) {
        return true;
      }
      return null;
    }
    if (v2 === 0) {
      while (pos < arg1.length && arg1[pos++] & 128) {}
    } else if (v2 === 2) {
      let num3 = 0;
      let num4 = 0;
      let v12 = false;
      while (pos < arg1.length) {
        const v13 = arg1[pos++];
        num3 |= (v13 & 127) << num4;
        if ((v13 & 128) === 0) {
          v12 = true;
          break;
        }
        num4 += 7;
        if (num4 > 28) {
          v12 = false;
          break;
        }
      }
      if (!v12) {
        return null;
      }
      if (num3 < 0 || num3 > 1048576) {
        return null;
      }
      if (pos + num3 > arg1.length) {
        return null;
      }
      pos += num3;
    } else if (v2 === 1) {
      pos += 8;
      if (pos > arg1.length) {
        return null;
      }
    } else if (v2 === 5) {
      pos += 4;
      if (pos > arg1.length) {
        return null;
      }
    } else {
      return null;
    }
  }
  return null;
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    encodeProtobufString: encodeProtobufString,
    decodeProtobufString: decodeProtobufString,
    decodeProtobufStringByField: decodeProtobufStringByField,
    decodeCheckUserLoginMethod: decodeCheckUserLoginMethod,
    extractSubMessageBytes: extractSubMessageBytes,
    decodeIsEligibleStrict: decodeIsEligibleStrict
  };
}
if (typeof window !== "undefined") {
  window.protobufHelper = {
    encodeProtobufString: encodeProtobufString,
    decodeProtobufString: decodeProtobufString,
    decodeProtobufStringByField: decodeProtobufStringByField,
    decodeCheckUserLoginMethod: decodeCheckUserLoginMethod,
    extractSubMessageBytes: extractSubMessageBytes,
    decodeIsEligibleStrict: decodeIsEligibleStrict
  };
}