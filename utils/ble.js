/**
 * 通用 BLE 封装（微信小程序原生 API，无后端依赖）
 *
 * 能力：
 *  - init()                     初始化蓝牙适配器
 *  - startScan() / stopScan()   扫描 / 停止扫描
 *  - getDevices()               当前设备列表（按信号强度排序，按配置前缀过滤）
 *  - connect(deviceId)          连接；config.discoverGatt 为 false 时只建立连接，不发现服务和特征
 *                               （为 true 时按 config 的 UUID 发现服务/特征；留空则自动挑选）
 *  - write(data)                自动分包 + 串行写队列（iOS 需等上一包回调后再写下一包）
 *  - sendHex(hex)               发送十六进制字符串
 *  - read()                     读取可读特征（结果通过 'data' 事件返回）
 *  - disconnect() / close()     断开连接 / 关闭适配器
 *
 * 事件（ble.on(event, handler)，返回值是取消监听的函数）：
 *  - 'devices'    (list)                          扫描到设备列表变化
 *  - 'scanState'  ({ scanning })                  扫描状态变化
 *  - 'adapter'    ({ available, discovering })    适配器状态变化
 *  - 'connection' ({ deviceId, connected })       连接建立 / 断开
 *  - 'data'       ({ deviceId, serviceId, characteristicId, value }) 收到通知或读结果，value 为 ArrayBuffer
 */
const format = require('./format');
const config = require('../config/ble-config');

const ERROR_MESSAGES = {
  10000: '蓝牙适配器未初始化',
  10001: '蓝牙未开启或当前不可用，请打开手机蓝牙后重试',
  10002: '没有找到指定设备',
  10003: '连接失败，请确认设备在附近、已上电且未被其他手机连接',
  10004: '没有找到指定服务',
  10005: '没有找到指定特征值',
  10006: '当前连接已断开',
  10007: '当前特征值不支持此操作',
  10008: '系统异常',
  10009: '手机系统不支持 BLE',
  10012: '操作超时',
  10013: '数据格式不正确'
};

function makeError(code, detail) {
  const base = ERROR_MESSAGES[code] || '蓝牙操作失败';
  const err = new Error(detail ? base + '：' + detail : base);
  err._isBleError = true;
  err.errCode = code;
  return err;
}

function normalizeError(err) {
  if (err && err._isBleError) return err;
  const src = err || {};
  const code = src.errCode !== undefined ? src.errCode : src.errno;
  const rawMsg = src.errMsg || src.message || '未知错误';
  let message = ERROR_MESSAGES[code];
  if (!message) {
    if (/privacy|not declared in the privacy/i.test(rawMsg)) {
      message = '隐私接口未授权：请在小程序后台《用户隐私保护指引》中声明“蓝牙”，并在弹窗中同意授权';
    } else if (/permission|auth deny|auth denied|authorize|denied/i.test(rawMsg)) {
      message = '缺少系统权限：Android 请开启系统定位，并允许微信使用“定位/附近的设备”权限；iOS 请允许微信使用蓝牙';
    } else if (/not available/i.test(rawMsg)) {
      message = ERROR_MESSAGES[10001];
    } else {
      message = rawMsg;
    }
  }
  const out = new Error(message);
  out._isBleError = true;
  out.errCode = code;
  out.errMsg = rawMsg;
  out.original = err;
  return out;
}

function wxCall(api, options) {
  return new Promise((resolve, reject) => {
    wx[api](
      Object.assign({}, options, {
        success: resolve,
        fail: (err) => reject(normalizeError(err))
      })
    );
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sameUuid(a, b) {
  return String(a || '').toLowerCase() === String(b || '').toLowerCase();
}

function getPlatform() {
  try {
    const info = typeof wx.getDeviceInfo === 'function' ? wx.getDeviceInfo() : wx.getSystemInfoSync();
    return (info && info.platform) || '';
  } catch (e) {
    return '';
  }
}

class BleClient {
  constructor() {
    this._listeners = {};
    this._deviceMap = {};
    this.adapterReady = false;
    this.scanning = false;
    this._scanTimer = null;
    this._namePrefix = '';
    this._resetConnection();
    this._bindWxEvents();
  }

  _resetConnection() {
    this.connected = false;
    this.deviceId = '';
    this.serviceId = '';
    this.characteristics = { write: null, notify: null, read: null };
    this.writeType = 'write';
    this.mtu = 23;
    this.chunkSize = config.chunkSize || 20;
    this._writeQueue = Promise.resolve();
  }

  _bindWxEvents() {
    wx.onBluetoothAdapterStateChange((res) => {
      this.adapterReady = !!(res && res.available);
      if (!this.adapterReady) {
        this.scanning = false;
        this._clearScanTimer();
      }
      this._emit('adapter', {
        available: this.adapterReady,
        discovering: !!(res && res.discovering)
      });
    });

    wx.onBluetoothDeviceFound((res) => {
      const list = (res && res.devices) || [];
      if (!list.length) return;
      let changed = false;
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (!d || !d.deviceId) continue;
        const prev = this._deviceMap[d.deviceId] || {};
        this._deviceMap[d.deviceId] = Object.assign({}, prev, d);
        changed = true;
      }
      if (changed) this._emit('devices', this.getDevices());
    });

    wx.onBLEConnectionStateChange((res) => {
      if (res && res.deviceId && res.deviceId === this.deviceId && !res.connected) {
        this._handleDisconnected(res.deviceId);
      }
    });

    wx.onBLECharacteristicValueChange((res) => {
      if (!res || res.deviceId !== this.deviceId) return;
      this._emit('data', {
        deviceId: res.deviceId,
        serviceId: res.serviceId,
        characteristicId: res.characteristicId,
        value: res.value
      });
    });
  }

  on(event, handler) {
    if (typeof handler !== 'function') return () => {};
    const arr = this._listeners[event] || (this._listeners[event] = []);
    arr.push(handler);
    return () => this.off(event, handler);
  }

  off(event, handler) {
    const arr = this._listeners[event];
    if (!arr) return;
    const idx = arr.indexOf(handler);
    if (idx >= 0) arr.splice(idx, 1);
  }

  _emit(event, payload) {
    const arr = this._listeners[event];
    if (!arr || !arr.length) return;
    arr.slice().forEach((handler) => {
      try {
        handler(payload);
      } catch (e) {
        console.error('[ble] listener error:', e);
      }
    });
  }

  _clearScanTimer() {
    if (this._scanTimer) {
      clearTimeout(this._scanTimer);
      this._scanTimer = null;
    }
  }

  // ---------- 适配器 ----------

  async init() {
    if (this.adapterReady) return;
    await wxCall('openBluetoothAdapter');
    this.adapterReady = true;
    this._emit('adapter', { available: true });
  }

  async getAdapterState() {
    if (!this.adapterReady) return { available: false, discovering: false };
    try {
      const res = await wxCall('getBluetoothAdapterState');
      this.adapterReady = !!res.available;
      return res;
    } catch (e) {
      return { available: this.adapterReady, discovering: this.scanning };
    }
  }

  // ---------- 扫描 ----------

  async startScan(options) {
    options = options || {};
    const timeout = options.timeout != null ? options.timeout : config.scanTimeout || 10000;
    const namePrefix = options.namePrefix != null ? options.namePrefix : config.deviceNamePrefix || '';

    await this.init();
    if (this.scanning) await this.stopScan();

    this._deviceMap = {};
    this._namePrefix = namePrefix;
    this._emit('devices', []);

    const scanOptions = { allowDuplicatesKey: false };
    if (Array.isArray(config.scanServiceUUIDs) && config.scanServiceUUIDs.length > 0) {
      scanOptions.services = config.scanServiceUUIDs;
    }

    await wxCall('startBluetoothDevicesDiscovery', scanOptions);
    this.scanning = true;
    this._emit('scanState', { scanning: true });

    // 取回适配器已缓存的设备（部分机型前几秒可能收不到 onBluetoothDeviceFound）
    try {
      const res = await wxCall('getBluetoothDevices');
      const cached = res.devices || [];
      for (let i = 0; i < cached.length; i++) {
        const d = cached[i];
        if (!d || !d.deviceId) continue;
        this._deviceMap[d.deviceId] = Object.assign({}, this._deviceMap[d.deviceId], d);
      }
      if (cached.length) this._emit('devices', this.getDevices());
    } catch (e) {
      // 忽略：不影响扫描
    }

    this._clearScanTimer();
    this._scanTimer = setTimeout(() => {
      this.stopScan().catch(() => {});
    }, timeout);
  }

  async stopScan() {
    this._clearScanTimer();
    if (!this.scanning) return;
    this.scanning = false;
    try {
      await wxCall('stopBluetoothDevicesDiscovery');
    } catch (e) {
      // 适配器已关闭等情况直接忽略
    }
    this._emit('scanState', { scanning: false });
  }

  getDevices() {
    const prefix = (this._namePrefix || '').toLowerCase();
    const list = Object.keys(this._deviceMap)
      .map((id) => {
        const d = this._deviceMap[id];
        const name = String(d.name || d.localName || '').trim();
        return {
          deviceId: d.deviceId,
          name,
          localName: d.localName || '',
          RSSI: typeof d.RSSI === 'number' ? d.RSSI : null,
          advertisData: d.advertisData,
          advertisServiceUUIDs: d.advertisServiceUUIDs || []
        };
      })
      .filter((d) => {
        if (!prefix) return true;
        return (d.name || d.localName || '').toLowerCase().indexOf(prefix) === 0;
      });
    list.sort((a, b) => (b.RSSI == null ? -999 : b.RSSI) - (a.RSSI == null ? -999 : a.RSSI));
    return list;
  }

  // ---------- 连接 ----------

  isConnected(deviceId) {
    return this.connected && (!deviceId || this.deviceId === deviceId);
  }

  getConnectionInfo() {
    return {
      deviceId: this.deviceId,
      connected: this.connected,
      serviceId: this.serviceId,
      writeUUID: this.characteristics.write ? this.characteristics.write.uuid : '',
      notifyUUID: this.characteristics.notify ? this.characteristics.notify.uuid : '',
      readUUID: this.characteristics.read ? this.characteristics.read.uuid : '',
      mtu: this.mtu,
      chunkSize: this.chunkSize
    };
  }

  async connect(deviceId) {
    if (!deviceId) throw makeError(10002, '缺少 deviceId');
    if (this.connected && this.deviceId === deviceId) return this.getConnectionInfo();

    await this.init();
    await this.stopScan();
    if (this.deviceId) await this.disconnect();

    this.deviceId = deviceId;
    try {
      await wxCall('createBLEConnection', {
        deviceId,
        timeout: config.connectTimeout || 10000
      });
    } catch (err) {
      this.deviceId = '';
      throw err;
    }

    this.connected = true;
    try {
      // discoverGatt: false 时只建立连接，不发现服务和特征（发现 → 连接 → 断开 阶段）
      if (config.discoverGatt !== false) {
        await this._discover(deviceId);
      }
    } catch (err) {
      this.connected = false;
      await this.disconnect().catch(() => {});
      throw err;
    }

    this._emit('connection', { deviceId, connected: true });
    return this.getConnectionInfo();
  }

  async _discover(deviceId) {
    const svcRes = await wxCall('getBLEDeviceServices', { deviceId });
    const allServices = svcRes.services || [];
    if (!allServices.length) throw makeError(10004, '设备没有暴露任何服务');

    let candidates = allServices.slice();
    if (config.serviceUUID) {
      candidates = candidates.filter((s) => sameUuid(s.uuid, config.serviceUUID));
      if (!candidates.length) {
        throw makeError(10004, '未找到服务 ' + config.serviceUUID + '，请检查配置或固件 GATT 定义');
      }
    } else {
      candidates.sort((a, b) => (b.isPrimary ? 1 : 0) - (a.isPrimary ? 1 : 0));
    }

    const found = { write: null, notify: null, read: null };

    for (let i = 0; i < candidates.length; i++) {
      const svc = candidates[i];
      let chars = [];
      try {
        const cRes = await wxCall('getBLEDeviceCharacteristics', { deviceId, serviceId: svc.uuid });
        chars = cRes.characteristics || [];
      } catch (e) {
        continue;
      }

      for (let j = 0; j < chars.length; j++) {
        const ch = chars[j];
        const p = ch.properties || {};
        const canWrite = !!(p.write || p.writeNoResponse);
        const canNotify = !!(p.notify || p.indicate);
        const canRead = !!p.read;

        if (!found.write && canWrite && (!config.writeUUID || sameUuid(ch.uuid, config.writeUUID))) {
          found.write = { uuid: ch.uuid, serviceId: svc.uuid, properties: p };
        }
        if (!found.notify && canNotify && (!config.notifyUUID || sameUuid(ch.uuid, config.notifyUUID))) {
          found.notify = { uuid: ch.uuid, serviceId: svc.uuid, properties: p };
        }
        if (!found.read && canRead && (!config.readUUID || sameUuid(ch.uuid, config.readUUID))) {
          found.read = { uuid: ch.uuid, serviceId: svc.uuid, properties: p };
        }
      }

      const doneWrite = !!found.write;
      const doneNotify = !config.notifyUUID || !!found.notify;
      const doneRead = !config.readUUID || !!found.read;
      if (doneWrite && doneNotify && doneRead) break;
      if (config.serviceUUID) break;
    }

    if (!found.write) {
      throw makeError(
        10005,
        config.writeUUID
          ? '未找到可写特征 ' + config.writeUUID
          : '未找到任何可写（write / writeNoResponse）特征'
      );
    }
    if (config.notifyUUID && !found.notify) {
      throw makeError(10005, '未找到可通知特征 ' + config.notifyUUID);
    }
    if (config.readUUID && !found.read) {
      throw makeError(10005, '未找到可读特征 ' + config.readUUID);
    }

    this.characteristics = { write: found.write, notify: found.notify, read: found.read };
    this.writeType = found.write.properties.write ? 'write' : 'writeNoResponse';
    this.serviceId = found.write.serviceId;

    if (found.notify) {
      await wxCall('notifyBLECharacteristicValueChange', {
        deviceId,
        serviceId: found.notify.serviceId,
        characteristicId: found.notify.uuid,
        state: true
      });
    }

    await this._negotiateMtu(deviceId);
  }

  async _negotiateMtu(deviceId) {
    this.mtu = 23;
    this.chunkSize = config.chunkSize || 20;
    if (!config.negotiateMtu) return;
    if (getPlatform() !== 'android' || typeof wx.setBLEMTU !== 'function') return;
    try {
      const res = await wxCall('setBLEMTU', { deviceId, mtu: config.mtu || 247 });
      const mtu = (res && res.mtu) || config.mtu || 247;
      if (mtu > 23) {
        this.mtu = mtu;
        this.chunkSize = mtu - 3;
      }
    } catch (e) {
      // 协商失败保持默认 20 字节分包
    }
  }

  _handleDisconnected(deviceId) {
    if (!this.deviceId) return;
    if (deviceId && deviceId !== this.deviceId) return;
    const wasConnected = this.connected;
    const id = this.deviceId;
    this._resetConnection();
    if (wasConnected) this._emit('connection', { deviceId: id, connected: false });
  }

  async disconnect() {
    const id = this.deviceId;
    if (!id) return;
    try {
      await wxCall('closeBLEConnection', { deviceId: id });
    } catch (e) {
      // 已断开时忽略
    }
    this._handleDisconnected(id);
  }

  // ---------- 数据收发 ----------

  write(data, options) {
    options = options || {};
    if (!this.connected) {
      return Promise.reject(makeError(10006));
    }
    if (!this.characteristics.write) {
      return Promise.reject(makeError(10007, '未发现可写特征（未开启 GATT 发现或设备没有写特征）'));
    }
    let bytes;
    try {
      bytes = format.toUint8Array(data);
    } catch (e) {
      return Promise.reject(e);
    }
    if (!bytes.length) return Promise.resolve({ bytes: 0, chunks: 0 });

    const chunkSize = Math.max(1, options.chunkSize || this.chunkSize || 20);
    const interval = options.interval != null ? options.interval : config.writeInterval || 0;
    const chunks = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(bytes.subarray(i, i + chunkSize));
    }

    const deviceId = this.deviceId;
    const writeChar = this.characteristics.write;
    const writeType = this.writeType;

    const task = async () => {
      for (let i = 0; i < chunks.length; i++) {
        if (!this.connected || this.deviceId !== deviceId) throw makeError(10006);
        const c = chunks[i];
        const value = c.buffer.slice(c.byteOffset, c.byteOffset + c.byteLength);
        const params = {
          deviceId,
          serviceId: writeChar.serviceId,
          characteristicId: writeChar.uuid,
          value
        };
        if (writeType) params.writeType = writeType;
        await wxCall('writeBLECharacteristicValue', params);
        if (interval > 0 && i < chunks.length - 1) await sleep(interval);
      }
      return { bytes: bytes.length, chunks: chunks.length };
    };

    const p = this._writeQueue.then(task);
    this._writeQueue = p.then(
      () => {},
      () => {}
    );
    return p;
  }

  sendHex(hex, options) {
    return this.write(format.hexToBytes(hex), options);
  }

  async read() {
    if (!this.connected) throw makeError(10006);
    if (!this.characteristics.read) throw makeError(10007, '设备没有可读特征');
    const c = this.characteristics.read;
    await wxCall('readBLECharacteristicValue', {
      deviceId: this.deviceId,
      serviceId: c.serviceId,
      characteristicId: c.uuid
    });
    return true;
  }

  // ---------- 关闭 ----------

  async close() {
    try {
      await this.stopScan();
    } catch (e) {}
    try {
      await this.disconnect();
    } catch (e) {}
    if (this.adapterReady) {
      try {
        await wxCall('closeBluetoothAdapter');
      } catch (e) {}
    }
    this.adapterReady = false;
    this._emit('adapter', { available: false });
  }
}

module.exports = new BleClient();
