/**
 * BLE 配置：真机调试前按你的固件 GATT 定义修改这里
 */
module.exports = {
  // ===== 设备过滤 =====
  // 只显示名称以该前缀开头的设备；留空表示显示全部（例如固件广播名定为 BLE-HEX 就填 'BLE-HEX'）
  deviceNamePrefix: '',

  // ===== 连接行为 =====
  // false = 仅连接模式：只做 发现 → 连接 → 断开，连接后不发现服务和特征（当前阶段用这个）
  // true  = 连接后自动发现 Service / Write / Notify 并开启通知（以后做 HEX 收发时改成 true）
  discoverGatt: false,

  // ===== GATT UUID（仅 discoverGatt: true 时使用，统一小写）=====
  // 以后用 Nordic UART Service (NUS) 的推荐值：
  //   Service: 6e400001-b5a3-f393-e0a9-e50e24dcca9e
  //   Write  : 6e400002-b5a3-f393-e0a9-e50e24dcca9e
  //   Notify : 6e400003-b5a3-f393-e0a9-e50e24dcca9e
  // 三项都留空 = 自动遍历所有服务挑第一个有 write / notify 属性的特征（仅探索用）
  serviceUUID: '',
  // 写特征（手机 → 固件），需要 write 或 writeNoResponse 属性
  writeUUID: '',
  // 通知特征（固件 → 手机），需要 notify 或 indicate 属性；留空则不使能通知
  notifyUUID: '',
  // 读特征（可选）
  readUUID: '',

  // 扫描时按 service UUID 过滤（可选，一般留空；部分设备广播包里不带 UUID，填了反而搜不到）
  scanServiceUUIDs: [],

  // ===== 连接与分包 =====
  connectTimeout: 10000, // 连接超时，毫秒
  scanTimeout: 10000, // 自动停止扫描时间，毫秒
  chunkSize: 20, // 单次写入字节数：BLE 默认 MTU 23 → 20 字节有效载荷
  writeInterval: 0, // 分包之间的间隔毫秒（固件处理慢时可设 10~50）
  negotiateMtu: false, // 是否协商更大 MTU（仅 Android 生效）
  mtu: 247, // 协商目标 MTU；成功后 chunkSize 自动改为 mtu - 3

  // ===== 快捷指令（设备页的快捷按钮）=====
  // 示例：{ name: '查询版本', hex: 'AA 55 01 00 00' }
  quickCommands: []
};
