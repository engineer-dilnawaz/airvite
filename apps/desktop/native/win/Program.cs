// LANDrop's Bluetooth on Windows: advertises LANDrop's service, answers hellos written to it, and looks for other
// LANDrops nearby. It knows nothing of keys or who anyone is: the LANDrop server does all of that, and talks to this
// over stdin and stdout, one JSON object per line (see apps/lan-server/src/bluetooth.ts, helperRadio). The same as
// the Mac's helper (native/mac/main.swift), through Windows' own Bluetooth.
using System.Collections.Concurrent;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Radios;
using Windows.Security.Cryptography;
using Windows.Storage.Streams;

static class Program
{
    static readonly Guid ServiceId = Guid.Parse("8f3a6c10-5b2e-4d7a-9c41-6e2f0b7d1a30");
    static readonly Guid ChallengeId = Guid.Parse("8f3a6c10-5b2e-4d7a-9c41-6e2f0b7d1a31");
    static readonly Guid HelloId = Guid.Parse("8f3a6c10-5b2e-4d7a-9c41-6e2f0b7d1a32");
    /** A LANDrop heard nearby is told to the server again at most this often. */
    static readonly TimeSpan NearbyEvery = TimeSpan.FromSeconds(30);
    const int MaxValue = 512;

    static readonly object Out = new();
    static string lastState = "";
    static Radio? radio;
    static GattServiceProvider? provider;
    static readonly BluetoothLEAdvertisementWatcher Watcher = new() { ScanningMode = BluetoothLEScanningMode.Passive };
    static bool wantScan;
    static readonly ConcurrentDictionary<ulong, DateTime> HeardAt = new();
    // Exchanges this computer started, waiting for the server's hello.
    static readonly ConcurrentDictionary<int, TaskCompletionSource<byte[]>> Hellos = new();
    // As the one answering: per device, the challenge it was given, what it wrote, and the answer to read.
    static readonly ConcurrentDictionary<string, byte[]> Challenges = new();
    static readonly ConcurrentDictionary<string, byte[]> Written = new();
    static readonly ConcurrentDictionary<string, byte[]> Replies = new();
    static readonly ConcurrentDictionary<int, TaskCompletionSource<byte[]>> Asks = new();
    static int nextAsk;

    static void Emit(object message)
    {
        lock (Out)
        {
            Console.Out.WriteLine(JsonSerializer.Serialize(message));
            Console.Out.Flush();
        }
    }

    static void Report(string state)
    {
        if (state == lastState) return;
        lastState = state;
        Emit(new { op = "state", state });
    }

    static IBuffer Buffer(byte[] bytes) => CryptographicBuffer.CreateFromByteArray(bytes);
    static byte[] Bytes(IBuffer? buffer)
    {
        if (buffer == null || buffer.Length == 0) return [];
        CryptographicBuffer.CopyToByteArray(buffer, out var bytes);
        return bytes;
    }

    static async Task Main()
    {
        var adapter = await BluetoothAdapter.GetDefaultAsync();
        if (adapter == null || !adapter.IsLowEnergySupported) Report("unsupported");
        else
        {
            radio = await adapter.GetRadioAsync();
            if (radio == null) Report("unsupported");
            else
            {
                radio.StateChanged += async (_, _) => await RadioChanged(adapter);
                await RadioChanged(adapter);
            }
        }
        Watcher.AdvertisementFilter.Advertisement.ServiceUuids.Add(ServiceId);
        Watcher.Received += (_, e) =>
        {
            var now = DateTime.UtcNow;
            if (HeardAt.TryGetValue(e.BluetoothAddress, out var at) && now - at < NearbyEvery) return;
            HeardAt[e.BluetoothAddress] = now;
            Emit(new { op = "nearby", handle = e.BluetoothAddress.ToString("x") });
        };
        // The server's side, a line at a time. Its end closing means it quit: so does this.
        string? line;
        while ((line = await Console.In.ReadLineAsync()) != null)
        {
            JsonNode? m;
            try { m = JsonNode.Parse(line); } catch (JsonException) { continue; }
            if (m == null) continue;
            var id = m["id"]?.GetValue<int>() ?? -1;
            byte[] data = m["data"]?.GetValue<string>() is { } b64 ? Convert.FromBase64String(b64) : [];
            switch (m["op"]?.GetValue<string>())
            {
                case "scan": wantScan = m["on"]?.GetValue<bool>() ?? false; Scan(); break;
                case "connect": _ = Connect(id, m["handle"]?.GetValue<string>() ?? ""); break;
                case "hello": if (Hellos.TryGetValue(id, out var hello)) hello.TrySetResult(data); break;
                case "answer": if (Asks.TryRemove(id, out var ask)) ask.TrySetResult(data); break;
                case "turnOn": _ = TurnOn(); break;
            }
        }
    }

    static async Task RadioChanged(BluetoothAdapter adapter)
    {
        var on = radio?.State == RadioState.On;
        Report(on ? "on" : "off");
        if (on && provider == null) await Serve(adapter);
        Scan();
    }

    /** Turns Bluetooth on: Windows lets a desktop app do that, once it's allowed to control the radio. */
    static async Task TurnOn()
    {
        if (radio == null || radio.State == RadioState.On) return;
        if (await Radio.RequestAccessAsync() != RadioAccessStatus.Allowed) return;
        await radio.SetStateAsync(RadioState.On);
    }

    // Looking for others.

    static void Scan()
    {
        var look = wantScan && radio?.State == RadioState.On;
        if (look && Watcher.Status != BluetoothLEAdvertisementWatcherStatus.Started) Watcher.Start();
        else if (!look && Watcher.Status == BluetoothLEAdvertisementWatcherStatus.Started) Watcher.Stop();
    }

    static async Task Connect(int id, string handle)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        var hello = new TaskCompletionSource<byte[]>(TaskCreationOptions.RunContinuationsAsynchronously);
        Hellos[id] = hello;
        try
        {
            using var device = await BluetoothLEDevice.FromBluetoothAddressAsync(Convert.ToUInt64(handle, 16)).AsTask(timeout.Token)
                ?? throw new Exception("Not nearby");
            var services = await device.GetGattServicesForUuidAsync(ServiceId, BluetoothCacheMode.Uncached).AsTask(timeout.Token);
            using var service = services.Services.FirstOrDefault() ?? throw new Exception("Not LANDrop");
            var challenge = (await service.GetCharacteristicsForUuidAsync(ChallengeId, BluetoothCacheMode.Uncached).AsTask(timeout.Token)).Characteristics.FirstOrDefault();
            var helloChar = (await service.GetCharacteristicsForUuidAsync(HelloId, BluetoothCacheMode.Uncached).AsTask(timeout.Token)).Characteristics.FirstOrDefault();
            if (challenge == null || helloChar == null) throw new Exception("Not LANDrop");
            var read = await challenge.ReadValueAsync(BluetoothCacheMode.Uncached).AsTask(timeout.Token);
            if (read.Status != GattCommunicationStatus.Success) throw new Exception("Couldn't read the challenge");
            Emit(new { op = "challenge", id, data = Convert.ToBase64String(Bytes(read.Value)) });
            var bytes = await hello.Task.WaitAsync(timeout.Token);
            var wrote = await helloChar.WriteValueWithResultAsync(Buffer(bytes), GattWriteOption.WriteWithResponse).AsTask(timeout.Token);
            if (wrote.Status != GattCommunicationStatus.Success) throw new Exception("Couldn't write the hello");
            var reply = await helloChar.ReadValueAsync(BluetoothCacheMode.Uncached).AsTask(timeout.Token);
            if (reply.Status != GattCommunicationStatus.Success) throw new Exception("Couldn't read the answer");
            Emit(new { op = "reply", id, data = Convert.ToBase64String(Bytes(reply.Value)) });
        }
        catch (Exception e)
        {
            Emit(new { op = "failed", id, error = e is OperationCanceledException ? "Timed out" : e.Message });
        }
        finally
        {
            Hellos.TryRemove(id, out _);
        }
    }

    // Being found.

    static async Task Serve(BluetoothAdapter adapter)
    {
        if (!adapter.IsPeripheralRoleSupported) return;
        var created = await GattServiceProvider.CreateAsync(ServiceId);
        if (created.Error != BluetoothError.Success) return;
        var service = created.ServiceProvider;
        var challenge = await service.Service.CreateCharacteristicAsync(ChallengeId, new GattLocalCharacteristicParameters
        {
            CharacteristicProperties = GattCharacteristicProperties.Read,
            ReadProtectionLevel = GattProtectionLevel.Plain,
        });
        var hello = await service.Service.CreateCharacteristicAsync(HelloId, new GattLocalCharacteristicParameters
        {
            CharacteristicProperties = GattCharacteristicProperties.Read | GattCharacteristicProperties.Write,
            ReadProtectionLevel = GattProtectionLevel.Plain,
            WriteProtectionLevel = GattProtectionLevel.Plain,
        });
        if (challenge.Error != BluetoothError.Success || hello.Error != BluetoothError.Success) return;
        challenge.Characteristic.ReadRequested += ChallengeRead;
        hello.Characteristic.ReadRequested += HelloRead;
        hello.Characteristic.WriteRequested += HelloWritten;
        // Only the service: no name, nothing that says whose it is.
        service.StartAdvertising(new GattServiceProviderAdvertisingParameters { IsConnectable = true, IsDiscoverable = true });
        provider = service;
    }

    static void Respond(GattReadRequest request, byte[]? value)
    {
        if (value == null || request.Offset > value.Length) request.RespondWithProtocolError(GattProtocolError.InvalidOffset);
        else request.RespondWithValue(Buffer(value[(int)request.Offset..]));
    }

    static async void ChallengeRead(GattLocalCharacteristic sender, GattReadRequestedEventArgs args)
    {
        var deferral = args.GetDeferral();
        var request = await args.GetRequestAsync();
        if (request == null) { deferral.Complete(); return; }
        var who = args.Session.DeviceId.Id;
        if (request.Offset == 0)
        {
            Challenges[who] = RandomNumberGenerator.GetBytes(16);
            Written[who] = [];
            Replies.TryRemove(who, out _);
        }
        Respond(request, Challenges.GetValueOrDefault(who));
        deferral.Complete();
    }

    static async void HelloWritten(GattLocalCharacteristic sender, GattWriteRequestedEventArgs args)
    {
        var deferral = args.GetDeferral();
        var request = await args.GetRequestAsync();
        if (request == null) { deferral.Complete(); return; }
        var who = args.Session.DeviceId.Id;
        var value = Bytes(request.Value);
        byte[] before = request.Offset == 0 ? [] : Written.GetValueOrDefault(who) ?? [];
        var ok = request.Offset <= before.Length && request.Offset + value.Length <= MaxValue;
        if (ok) Written[who] = [.. before.AsSpan(0, (int)request.Offset), .. value];
        if (request.Option == GattWriteOption.WriteWithResponse)
        {
            if (ok) request.Respond();
            else request.RespondWithProtocolError(GattProtocolError.InvalidOffset);
        }
        deferral.Complete();
    }

    static async void HelloRead(GattLocalCharacteristic sender, GattReadRequestedEventArgs args)
    {
        var deferral = args.GetDeferral();
        var request = await args.GetRequestAsync();
        if (request == null) { deferral.Complete(); return; }
        var who = args.Session.DeviceId.Id;
        if (request.Offset == 0 && Challenges.TryGetValue(who, out var challenge))
        {
            // The answer is the server's: held until it gives it, which is quick.
            var id = Interlocked.Increment(ref nextAsk);
            var answer = new TaskCompletionSource<byte[]>(TaskCreationOptions.RunContinuationsAsynchronously);
            Asks[id] = answer;
            Emit(new { op = "ask", id, challenge = Convert.ToBase64String(challenge), hello = Convert.ToBase64String(Written.GetValueOrDefault(who) ?? []) });
            try { Replies[who] = await answer.Task.WaitAsync(TimeSpan.FromSeconds(5)); }
            catch (TimeoutException) { Asks.TryRemove(id, out _); Replies[who] = []; }
        }
        Respond(request, Replies.GetValueOrDefault(who));
        deferral.Complete();
    }
}
