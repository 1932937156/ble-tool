const ble = require('../../utils/ble');
const config = require('../../config/ble-config');

Page({
  data: {
    adapterReady: false,
    scanning: false,
    devices: [],
    errorMsg: '',
    namePrefix: config.deviceNamePrefix || ''
  },

  onLoad() {
    this._offDevices = ble.on('devices', (list) => {
      this.setData({ devices: this._formatDevices(list) });
    });
    this._offAdapter = ble.on('adapter', (state) => {
      this.setData({ adapterReady: !!state.available });
    });
    this._offScan = ble.on('scanState', (state) => {
      this.setData({ scanning: !!state.scanning });
    });
  },

  onShow() {
    this._initAdapter();
  },

  onUnload() {
    if (this._offDevices) this._offDevices();
    if (this._offAdapter) this._offAdapter();
    if (this._offScan) this._offScan();
  },

  async _initAdapter() {
    try {
      await ble.init();
      this.setData({ adapterReady: true, errorMsg: '' });
    } catch (err) {
      this.setData({ adapterReady: false, errorMsg: (err && err.message) || '蓝牙初始化失败' });
    }
  },

  _formatDevices(list) {
    return (list || []).map((d) => ({
      deviceId: d.deviceId,
      name: d.name || d.localName || '未知设备',
      rssiText: typeof d.RSSI === 'number' ? d.RSSI + ' dBm' : ''
    }));
  },

  async onStartScan() {
    this.setData({ errorMsg: '' });
    try {
      await ble.startScan({ timeout: config.scanTimeout || 10000 });
    } catch (err) {
      const msg = (err && err.message) || '扫描失败';
      this.setData({ errorMsg: msg });
      wx.showToast({ title: msg, icon: 'none', duration: 3000 });
    }
  },

  async onStopScan() {
    try {
      await ble.stopScan();
    } catch (err) {
      // ignore
    }
  },

  onTapDevice(e) {
    const deviceId = e.currentTarget.dataset.id;
    const name = e.currentTarget.dataset.name || '';
    if (!deviceId) return;
    wx.navigateTo({
      url:
        '/pages/device/device?deviceId=' +
        encodeURIComponent(deviceId) +
        '&name=' +
        encodeURIComponent(name)
    });
  },

  onOpenBluetoothSetting() {
    if (typeof wx.openSystemBluetoothSetting === 'function') {
      wx.openSystemBluetoothSetting({
        fail: () => {
          wx.showToast({ title: '请到手机系统设置中打开蓝牙', icon: 'none' });
        }
      });
    } else {
      wx.showToast({ title: '请到手机系统设置中打开蓝牙', icon: 'none' });
    }
  },

  onRetryInit() {
    this._initAdapter();
  }
});
