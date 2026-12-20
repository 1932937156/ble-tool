# BLE 工具小程序（原生骨架 + ble.js 封装）

一个「扫描 → 连接 → 收发数据」的原生微信小程序骨架：无登录、无后端、无云开发。
源码全部是纯文本文件，**不需要先装开发者工具**；装好后直接导入本目录即可。

> 说明：这些代码是在没有开发者工具的环境下生成的，尚未实际编译和真机运行过。
> 导入后如果有报错或真机行为不对，把完整报错和现象发给我，我来改。

## 目录结构

```
ble-tool/
├── app.js / app.json / app.wxss    小程序入口与全局配置
├── project.config.json             项目配置（appid 已填：wx0416f75bf4b60bf8）
├── sitemap.json
├── config/
│   └── ble-config.js               ★ 所有 BLE 参数集中在这里，真机前必改
├── utils/
│   ├── ble.js                      ★ 通用 BLE 封装（单例）
│   └── format.js                   ArrayBuffer / Uint8Array / HEX / ASCII / UTF-8 转换
└── pages/
    ├── index/                      扫描页：初始化、扫描、设备列表
    └── device/                     设备页：连接、特征信息、收发日志、HEX 发送
```

## 装好开发者工具后怎么打开

1. 安装「微信开发者工具」，微信扫码登录
2. 「导入项目」→ 目录选本文件夹 → AppID 填你自己的小程序 AppID
   - `project.config.json` 里已填好 AppID `wx0416f75bf4b60bf8`，导入时确认一致即可
3. 点「编译」，模拟器里能看到扫描页（**模拟器不支持蓝牙**，真机才有效）

## 真机测试前要做的 4 件事

1. 看 `config/ble-config.js`：当前 `discoverGatt: false`（仅连接模式：只做 发现 → 连接 → 断开，连接后不发现服务/特征，不要求固件实现任何 GATT 服务）；
   以后要做 HEX 收发时把它改成 `true` 并填 `serviceUUID` / `writeUUID` / `notifyUUID`（注释里给了 NUS 推荐值）。设备名前缀（`deviceNamePrefix`）定了广播名后再填。
2. 小程序后台配置《用户隐私保护指引》：设置 → 基本设置 → 服务内容声明 → 用户隐私保护指引 →
   勾选「蓝牙」并如实填写用途。**真机上未声明会调不起蓝牙接口。**
   - 开发者工具本地调试可临时勾选「详情 → 本地设置 → 不校验隐私接口」
3. Android 手机：打开系统「位置信息」，并允许微信使用「定位 / 附近的设备」权限；
   iOS：允许微信使用蓝牙。手机系统蓝牙开关要先打开。
4. 点工具栏「真机调试」或「预览」扫码，在手机上操作。

## 已实现的功能

- **扫描页**：初始化适配器、开始/停止扫描、按名称前缀过滤、按信号强度排序、超时自动停止
- **设备页**：自动连接、断开/重连、离开页面自动断开；仅连接模式下只显示连接状态；
  开启 `discoverGatt` 后还会显示 Service / Write / Notify 特征与 MTU / 分包大小、收发日志（HEX + ASCII）、
  HEX 发送（自动分包 + 串行写队列）、快捷指令
- **utils/ble.js**：事件驱动的单例封装，错误码统一映射为中文提示

## ble.js 速查

方法：

| 方法 | 说明 |
|---|---|
| `ble.init()` | 初始化适配器（幂等）；失败抛出带中文 message 的 Error |
| `ble.startScan({ timeout, namePrefix })` | 开始扫描，到时间自动停止 |
| `ble.stopScan()` | 停止扫描 |
| `ble.getDevices()` | 当前设备列表 |
| `ble.connect(deviceId)` | 连接 + 发现服务/特征 + 使能 notify +（可选）协商 MTU，返回连接信息 |
| `ble.write(bytes, { chunkSize, interval })` | 写入，自动按 chunkSize 分包，串行队列 |
| `ble.sendHex('AA 55 01')` | 发送 HEX 字符串（自动忽略空格/逗号/0x） |
| `ble.read()` | 读可读特征，结果通过 `data` 事件返回 |
| `ble.disconnect()` / `ble.close()` | 断开连接 / 关闭适配器 |
| `ble.getConnectionInfo()` | `{ deviceId, connected, serviceId, writeUUID, notifyUUID, readUUID, mtu, chunkSize }` |

事件（`const off = ble.on(event, handler)`，调用 `off()` 取消）：

| 事件 | 载荷 |
|---|---|
| `devices` | 设备列表（扫描期间持续触发） |
| `scanState` | `{ scanning }` |
| `adapter` | `{ available }` |
| `connection` | `{ deviceId, connected }` |
| `data` | `{ deviceId, serviceId, characteristicId, value: ArrayBuffer }` |

要点：
- 写入是最多 20 字节一包（`chunkSize`），**必须等上一包 success 再发下一包**，封装里已用队列处理
- 收到数据是 `ArrayBuffer`，用 `format.bytesToHex(value, ' ')` 转 HEX
- 只有 Android 支持 `wx.setBLEMTU`；`negotiateMtu: true` 时协商成功后 `chunkSize` 自动变为 `mtu - 3`
- 切后台/锁屏后连接可能断开，无后台常驻；回到前台用「连接」按钮重连

## 当前阶段与后续

当前阶段（`discoverGatt: false`）：只验证 **发现设备 → 连接 → 断开** 三个动作，连接任意 BLE 设备都行，不要求固件实现任何服务；
设备页只显示连接状态和连接/断开按钮。

后续做 **HEX 收发调试** 时：把 `discoverGatt` 改为 `true`，并按注释填 `serviceUUID` / `writeUUID` / `notifyUUID`
（推荐 NUS：`6e400001-...` / `6e400002-...` / `6e400003-...`，固件收到 write 原样 notify 回显），
设备页会显示特征信息、收发日志和发送框。

## 平台侧待办（个人主体）

- **体验版**：个人号即可（上传 → 设体验版 → 加体验成员），免备案、免审核、免认证，体验成员约 15 人
- **隐私保护指引**：真机前必须在小程序后台声明「蓝牙」
- **正式发布**：个人主体不能微信认证、不能选「工具—设备管理」类目，BLE 硬件工具正式发布大概率受阻；
  体验版验收后再决定：用个人号尝试提交审核，或换企业/个体户主体（同一套代码，换 AppID 即可）
- **备案**：正式发布前置（免费，1~3 周）；体验版不需要；决定用个人号发布时再提交

## 已知限制

- 仅支持 BLE，不支持经典蓝牙 SPP
- 自动发现特征（UUID 留空）只适合探索，多服务设备请填准 UUID
- 若固件需要帧间延时，调 `config.writeInterval`（毫秒）
