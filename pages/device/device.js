const ble = require('../../utils/ble');
const format = require('../../utils/format');
const config = require('../../config/ble-config');

let logSeq = 0;

function pad(n, len) {
  let s = String(n);
  while (s.length < (len || 2)) s = '0' + s;
  return s;
}

function timeText(d) {
  return (
    pad(d.getHours()) +
    ':' +
    pad(d.getMinutes()) +
    ':' +
    pad(d.getSeconds()) +
    '.' +
    pad(d.getMilliseconds(), 3)
  );
}

Page({
  data: {
    deviceId: '',
    deviceName: '',
    connected: false,
    connecting: false,
    errorMsg: '',
    serviceId: '',
    writeUUID: '',
    notifyUUID: '',
    mtu: 23,
    chunkSize: config.chunkSize || 20,
    gattEnabled: !!config.discoverGatt,
    logs: [],
    input: '',
    quickCommands: config.quickCommands || []
  },

  onLoad(options) {
    const deviceId = options.deviceId ? decodeURIComponent(options.deviceId) : '';
    const deviceName = options.name ? decodeURIComponent(options.name) : '';
    this.setData({ deviceId, deviceName: deviceName || '未命名设备' });
    wx.setNavigationBarTitle({ title: deviceName || '设备' });

    this._offData = ble.on('data', (evt) => {
      if (evt.deviceId === this.data.deviceId) this._appendLog('RX', evt.value);
    });

    this._offConn = ble.on('connection', (evt) => {
      if (evt.deviceId !== this.data.deviceId) return;
      if (evt.connected) {
        this._applyConnectionInfo(ble.getConnectionInfo());
        if (this.data.gattEnabled) this._appendLog('SYS', '已连接');
      } else {
        this.setData({ connected: false, connecting: false });
        if (this.data.gattEnabled) this._appendLog('SYS', '连接已断开');
      }
    });

    if (deviceId) {
      this._doConnect();
    } else {
      this.setData({ errorMsg: '缺少设备 ID' });
    }
  },

  onUnload() {
    if (this._offData) this._offData();
    if (this._offConn) this._offConn();
    // 离开设备页自动断开，避免残留连接影响下一次扫描
    ble.disconnect().catch(() => {});
  },

  _doConnect() {
    if (this.data.connecting) return;
    this.setData({ connecting: true, errorMsg: '' });
    ble
      .connect(this.data.deviceId)
      .then((info) => {
        this._applyConnectionInfo(info);
      })
      .catch((err) => {
        const msg = (err && err.message) || '连接失败';
        this.setData({ connecting: false, connected: false, errorMsg: msg });
        wx.showToast({ title: msg, icon: 'none', duration: 3000 });
      });
  },

  _applyConnectionInfo(info) {
    this.setData({
      connected: !!info.connected,
      connecting: false,
      serviceId: info.serviceId || '',
      writeUUID: info.writeUUID || '',
      notifyUUID: info.notifyUUID || '',
      mtu: info.mtu || 23,
      chunkSize: info.chunkSize || config.chunkSize || 20
    });
  },

  onConnect() {
    this._doConnect();
  },

  onDisconnect() {
    ble.disconnect().catch((err) => {
      wx.showToast({ title: (err && err.message) || '断开失败', icon: 'none' });
    });
  },

  onInput(e) {
    this.setData({ input: e.detail.value });
  },

  onQuickSend(e) {
    const hex = e.currentTarget.dataset.hex || '';
    this.setData({ input: hex });
    this._sendHex(hex);
  },

  onSend() {
    this._sendHex(this.data.input);
  },

  _sendHex(hexText) {
    const raw = (hexText || '').trim();
    if (!raw) {
      wx.showToast({ title: '请输入 HEX 数据', icon: 'none' });
      return;
    }
    let bytes;
    try {
      bytes = format.hexToBytes(raw);
    } catch (err) {
      wx.showToast({ title: err.message, icon: 'none' });
      return;
    }
    if (!this.data.connected) {
      wx.showToast({ title: '设备未连接', icon: 'none' });
      return;
    }
    this._appendLog('TX', bytes);
    ble.write(bytes).catch((err) => {
      const msg = (err && err.message) || '发送失败';
      this._appendLog('SYS', '发送失败：' + msg);
      wx.showToast({ title: msg, icon: 'none', duration: 3000 });
    });
  },

  _appendLog(dir, data) {
    let hex = '';
    let ascii = '';
    if (typeof data === 'string') {
      hex = data;
    } else {
      try {
        const bytes = format.toUint8Array(data);
        hex = format.bytesToHex(bytes, ' ');
        ascii = format.bytesToAscii(bytes);
      } catch (e) {
        hex = String(data);
      }
    }
    const entry = {
      id: ++logSeq,
      time: timeText(new Date()),
      dir,
      hex,
      ascii
    };
    const logs = this.data.logs.concat([entry]);
    if (logs.length > 200) logs.splice(0, logs.length - 200);
    this.setData({ logs });
  },

  onClearLogs() {
    this.setData({ logs: [] });
  }
});
