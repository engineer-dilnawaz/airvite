// LANDrop's Bluetooth on a Mac: advertises LANDrop's service, answers hellos written to it, and looks for other
// LANDrops nearby. It knows nothing of keys or who anyone is: the LANDrop server does all of that, and talks to this
// over stdin and stdout, one JSON object per line (see apps/lan-server/src/bluetooth.ts, helperRadio).
import CoreBluetooth
import Foundation

let serviceId = CBUUID(string: "8F3A6C10-5B2E-4D7A-9C41-6E2F0B7D1A30")
let challengeId = CBUUID(string: "8F3A6C10-5B2E-4D7A-9C41-6E2F0B7D1A31")
let helloId = CBUUID(string: "8F3A6C10-5B2E-4D7A-9C41-6E2F0B7D1A32")
/** A LANDrop heard nearby is told to the server again at most this often. */
let nearbyEvery: TimeInterval = 30
let exchangeTimeout: TimeInterval = 15
let maxValue = 512

func emit(_ message: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: message), let line = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write((line + "\n").data(using: .utf8)!)
}

/** One exchange this Mac started: connect, read the challenge, write the server's hello, read the answer. */
final class Exchange {
    let id: Int
    let peripheral: CBPeripheral
    var challenge: CBCharacteristic?
    var hello: CBCharacteristic?
    var timer: DispatchWorkItem?
    init(id: Int, peripheral: CBPeripheral) { self.id = id; self.peripheral = peripheral }
}

final class Helper: NSObject, CBCentralManagerDelegate, CBPeripheralManagerDelegate, CBPeripheralDelegate {
    let queue = DispatchQueue(label: "landrop.bluetooth")
    var central: CBCentralManager!
    var manager: CBPeripheralManager!
    var lastState = ""
    var wantScan = false
    var heardAt: [UUID: Date] = [:]
    var known: [UUID: CBPeripheral] = [:]
    var exchanges: [UUID: Exchange] = [:]
    // As the one answering: per central, the challenge it was given, what it wrote, and the answer to read.
    var challenges: [UUID: Data] = [:]
    var hellos: [UUID: Data] = [:]
    var replies: [UUID: Data] = [:]
    var asks: [Int: CBATTRequest] = [:]
    var nextAsk = 0
    var advertising = false

    func start() {
        central = CBCentralManager(delegate: self, queue: queue)
        manager = CBPeripheralManager(delegate: self, queue: queue)
    }

    func report() {
        let state: String
        switch (CBManager.authorization, central.state, manager.state) {
        case (.denied, _, _), (.restricted, _, _): state = "denied"
        case (_, .unauthorized, _), (_, _, .unauthorized): state = "denied"
        case (_, .unsupported, _): state = "unsupported"
        case (_, .poweredOn, .poweredOn): state = "on"
        case (_, .poweredOff, _), (_, _, .poweredOff): state = "off"
        default: return
        }
        if state != lastState { lastState = state; emit(["op": "state", "state": state]) }
    }

    // MARK: Looking for others

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        report()
        scan()
    }

    func scan() {
        guard central.state == .poweredOn else { return }
        if wantScan { central.scanForPeripherals(withServices: [serviceId], options: [CBCentralManagerScanOptionAllowDuplicatesKey: true]) }
        else { central.stopScan() }
    }

    func centralManager(_ central: CBCentralManager, didDiscover peripheral: CBPeripheral, advertisementData: [String: Any], rssi RSSI: NSNumber) {
        known[peripheral.identifier] = peripheral
        let now = Date()
        if let at = heardAt[peripheral.identifier], now.timeIntervalSince(at) < nearbyEvery { return }
        heardAt[peripheral.identifier] = now
        emit(["op": "nearby", "handle": peripheral.identifier.uuidString])
    }

    func connect(id: Int, handle: String) {
        guard let uuid = UUID(uuidString: handle), let peripheral = known[uuid] ?? central.retrievePeripherals(withIdentifiers: [uuid]).first,
              central.state == .poweredOn, exchanges[uuid] == nil else {
            return emit(["op": "failed", "id": id, "error": "Not nearby"])
        }
        let exchange = Exchange(id: id, peripheral: peripheral)
        exchanges[uuid] = exchange
        let timer = DispatchWorkItem { [weak self] in self?.finish(uuid, error: "Timed out") }
        exchange.timer = timer
        queue.asyncAfter(deadline: .now() + exchangeTimeout, execute: timer)
        peripheral.delegate = self
        central.connect(peripheral)
    }

    func finish(_ uuid: UUID, reply: Data? = nil, error: String? = nil) {
        guard let exchange = exchanges.removeValue(forKey: uuid) else { return }
        exchange.timer?.cancel()
        if let reply { emit(["op": "reply", "id": exchange.id, "data": reply.base64EncodedString()]) }
        else { emit(["op": "failed", "id": exchange.id, "error": error ?? "Failed"]) }
        central.cancelPeripheralConnection(exchange.peripheral)
    }

    func hello(id: Int, data: Data) {
        guard let exchange = exchanges.values.first(where: { $0.id == id }), let hello = exchange.hello else { return }
        exchange.peripheral.writeValue(data, for: hello, type: .withResponse)
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        peripheral.discoverServices([serviceId])
    }

    func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: Error?) {
        finish(peripheral.identifier, error: error?.localizedDescription ?? "Couldn't connect")
    }

    func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: Error?) {
        finish(peripheral.identifier, error: "Disconnected")
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        guard let service = peripheral.services?.first(where: { $0.uuid == serviceId }) else { return finish(peripheral.identifier, error: "Not LANDrop") }
        peripheral.discoverCharacteristics([challengeId, helloId], for: service)
    }

    func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: Error?) {
        guard let exchange = exchanges[peripheral.identifier] else { return }
        exchange.challenge = service.characteristics?.first { $0.uuid == challengeId }
        exchange.hello = service.characteristics?.first { $0.uuid == helloId }
        guard let challenge = exchange.challenge, exchange.hello != nil else { return finish(peripheral.identifier, error: "Not LANDrop") }
        peripheral.readValue(for: challenge)
    }

    func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: Error?) {
        guard let exchange = exchanges[peripheral.identifier] else { return }
        if let error { return finish(peripheral.identifier, error: error.localizedDescription) }
        let value = characteristic.value ?? Data()
        if characteristic.uuid == challengeId { emit(["op": "challenge", "id": exchange.id, "data": value.base64EncodedString()]) }
        else if characteristic.uuid == helloId { finish(peripheral.identifier, reply: value) }
    }

    func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: Error?) {
        if let error { return finish(peripheral.identifier, error: error.localizedDescription) }
        peripheral.readValue(for: characteristic)
    }

    // MARK: Being found

    func peripheralManagerDidUpdateState(_ peripheral: CBPeripheralManager) {
        report()
        guard peripheral.state == .poweredOn, !advertising else { return }
        advertising = true
        let challenge = CBMutableCharacteristic(type: challengeId, properties: [.read], value: nil, permissions: [.readable])
        let hello = CBMutableCharacteristic(type: helloId, properties: [.read, .write], value: nil, permissions: [.readable, .writeable])
        let service = CBMutableService(type: serviceId, primary: true)
        service.characteristics = [challenge, hello]
        peripheral.add(service)
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didAdd service: CBService, error: Error?) {
        if error != nil { advertising = false; return }
        // Only the service: no name, nothing that says whose it is.
        peripheral.startAdvertising([CBAdvertisementDataServiceUUIDsKey: [serviceId]])
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveRead request: CBATTRequest) {
        let who = request.central.identifier
        if request.characteristic.uuid == challengeId {
            if request.offset == 0 {
                var bytes = Data(count: 16)
                _ = bytes.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, 16, $0.baseAddress!) }
                challenges[who] = bytes
                hellos[who] = Data()
                replies[who] = nil
            }
            return respond(request, with: challenges[who])
        }
        guard request.characteristic.uuid == helloId else { return manager.respond(to: request, withResult: .attributeNotFound) }
        if request.offset > 0 { return respond(request, with: replies[who]) }
        guard let challenge = challenges[who] else { return manager.respond(to: request, withResult: .readNotPermitted) }
        // The answer is the server's: held until it gives it, which is quick.
        nextAsk += 1
        let id = nextAsk
        asks[id] = request
        emit(["op": "ask", "id": id, "challenge": challenge.base64EncodedString(), "hello": (hellos[who] ?? Data()).base64EncodedString()])
        queue.asyncAfter(deadline: .now() + 5) { [weak self] in
            guard let self, let late = self.asks.removeValue(forKey: id) else { return }
            self.manager.respond(to: late, withResult: .unlikelyError)
        }
    }

    func answer(id: Int, data: Data) {
        guard let request = asks.removeValue(forKey: id) else { return }
        replies[request.central.identifier] = data
        respond(request, with: data)
    }

    func respond(_ request: CBATTRequest, with value: Data?) {
        guard let value, request.offset <= value.count else { return manager.respond(to: request, withResult: .invalidOffset) }
        request.value = value.subdata(in: request.offset..<value.count)
        manager.respond(to: request, withResult: .success)
    }

    func peripheralManager(_ peripheral: CBPeripheralManager, didReceiveWrite requests: [CBATTRequest]) {
        for request in requests {
            guard request.characteristic.uuid == helloId, let value = request.value else { return peripheral.respond(to: requests[0], withResult: .writeNotPermitted) }
            let who = request.central.identifier
            var hello = request.offset == 0 ? Data() : (hellos[who] ?? Data())
            guard request.offset <= hello.count, request.offset + value.count <= maxValue else { return peripheral.respond(to: requests[0], withResult: .invalidOffset) }
            hello = hello.prefix(request.offset) + value
            hellos[who] = hello
        }
        peripheral.respond(to: requests[0], withResult: .success)
    }
}

let helper = Helper()
helper.queue.sync { helper.start() }

// The server's side, a line at a time. Its end closing means it quit: so does this.
DispatchQueue.global().async {
    while let line = readLine() {
        guard let data = line.data(using: .utf8), let m = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let op = m["op"] as? String else { continue }
        let id = m["id"] as? Int ?? -1
        let bytes = (m["data"] as? String).flatMap { Data(base64Encoded: $0) } ?? Data()
        helper.queue.async {
            switch op {
            case "scan": helper.wantScan = m["on"] as? Bool ?? false; helper.scan()
            case "connect": helper.connect(id: id, handle: m["handle"] as? String ?? "")
            case "hello": helper.hello(id: id, data: bytes)
            case "answer": helper.answer(id: id, data: bytes)
            default: break
            }
        }
    }
    exit(0)
}

dispatchMain()
