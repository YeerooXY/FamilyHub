using System.Net;
using System.Text;
using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;

// Another device controlled from here: what a device tells about itself, choices that hold until it reports them, and the open
// request that collects a press at once.
internal static class RemoteControlChecks
{
    private static readonly string There = new('b', 32);
    private static int checks;
    private static void Check(bool ok, string message) { if (!ok) throw new Exception(message); checks++; }
    private static HttpResponseMessage Json(object value) => new(HttpStatusCode.OK)
        { Content = new StringContent(JsonSerializer.Serialize(value, FamilyHubApi.JsonOptions), Encoding.UTF8, "application/json") };

    private sealed class Clock : TimeProvider
    {
        private long now;
        public override long TimestampFrequency => 1000;
        public override long GetTimestamp() => now;
        public void Pass(double seconds) => now += (long)(seconds * 1000);
    }

    private sealed class Server(Func<HttpRequestMessage, string, Task<HttpResponseMessage>> answer) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) =>
            await answer(request, request.Content is null ? "" : await request.Content.ReadAsStringAsync(token));
    }

    public static async Task<int> RunAsync()
    {
        Values(); Shown();
        var pressed = new List<JsonElement>();
        var reports = new List<JsonElement>();
        var waits = new Queue<Func<HttpResponseMessage>>();
        var looks = 0; var background = false;
        Func<Task<HttpResponseMessage>> press = () => Task.FromResult(Json(new { ok = true }));
        FamilyHubApi Api(Uri origin) => new(origin, new Server(async (request, body) =>
        {
            switch (request.RequestUri!.AbsolutePath)
            {
                case "/api/playback/control": pressed.Add(JsonSerializer.Deserialize<JsonElement>(body)); return await press();
                case "/api/playback/activity": reports.Add(JsonSerializer.Deserialize<JsonElement>(body).GetProperty("device_info")); return Json(new { epoch = 1, in_background = background });
                case "/api/playback/wait": return waits.Dequeue()();
                case "/api/playback/devices": looks++; return Json(new { devices = new[] { new { id = There, name = "Kitchen", kind = "windows", volume = .4, age = 1 } } });
                case var path when path == $"/api/playback/devices/{There}/queue":
                    return Json(new { queue = new { track_ids = new[] { "abcdefghijk" }, index = 0 }, queue_rev = 7 });
                case "/api/connect": return Json(new { family_profiles = true, csrf_token = "boot", profiles = new[] { new { id = "alex", name = "Alex" } } });
                case "/api/profile/select": return Json(new { profile = new { id = "alex", name = "Alex" }, csrf_token = "selected", preferences = new { volume = 1 } });
                case "/api/listening/summary": return Json(new { });
                case "/api/library": return Json(new { results = Array.Empty<object>() });
                case "/api/playlists": return Json(new { playlists = Array.Empty<object>() });
                default: throw new Exception("Unexpected endpoint " + request.RequestUri);
            }
        }));
        var session = new MusicSession(Api);
        try
        {
            await session.ConnectServerAsync("https://remote-control.test");
            await session.SelectProfileAsync("alex");
            await ReportsAsync(session, reports, () => background = true);
            await BellAsync(session, waits);
            await PollAsync(session, () => looks);
            Arrivals(session);
            var queue = await session.Api!.GetDeviceQueueAsync(There);
            Check(queue is { Revision: 7, Queue: { IsValid: true, Index: 0 } }, "The list of another device was not read");
            // Last, because a press without a server makes the session reconnect.
            await ChoicesAsync(session, pressed, answer => press = answer);
        }
        finally { session.Api?.Dispose(); }
        return checks;
    }

    private static void Values()
    {
        PlaybackControl Read(string value) => JsonSerializer.Deserialize<PlaybackControl>("{\"action\":\"x\",\"value\":" + value + "}")!;
        Check(Read("0.35") is { Volume: .35, Shuffle: null, Repeat: null } && Read("true") is { Shuffle: true, Volume: null, Repeat: null }
            && Read("\"one\"") is { Repeat: "one", Volume: null, Shuffle: null }, "A pressed value was read as another kind");
        Check(Read("1.4").Volume is null && Read("-1").Volume is null && Read("\"both\"").Repeat is null && Read("null") is { Volume: null, Shuffle: null, Repeat: null },
            "A value outside its range was accepted");
        Check(QueueSongs.NextRepeat("off") == "all" && QueueSongs.NextRepeat("all") == "one" && QueueSongs.NextRepeat("one") == "off" && QueueSongs.NextRepeat(null) == "all",
            "The repeat button lost its order");
        var older = JsonSerializer.Deserialize<PlaybackDevice>("{\"id\":\"x\",\"kind\":\"windows\"}")!;
        Check(!older.Takes("volume") && !older.Takes("stop") && older is { Volume: null, Shuffle: null, RepeatMode: null }, "An older app seems to take a change");
        Check(RemoteControls.WhyNot(older, RemoteControls.Volume).StartsWith("Update", StringComparison.Ordinal)
            && RemoteControls.WhyNot(older with { Kind = "iphone" }, RemoteControls.Volume).Contains("own volume")
            && RemoteControls.WhyNot(older with { Kind = "iphone" }, RemoteControls.Shuffle).StartsWith("Update", StringComparison.Ordinal), "A control that is off names the wrong reason");
        // An Android phone gives its volume since this version, so an older app there needs the update. Where the volume is fixed, the update changes nothing.
        Check(RemoteControls.WhyNot(older with { Kind = "android" }, RemoteControls.Volume).StartsWith("Update", StringComparison.Ordinal)
            && RemoteControls.WhyNot(older with { Kind = "android", Accepts = ["shuffle", "repeat", "stop"] }, RemoteControls.Volume).Contains("own volume"), "An Android phone without a volume names the wrong reason");
        var phone = new Phone();
        Check(phone.Level == .4 && phone.Now == 6, "A phone's sixth step of fifteen was not read as 0.4");
        phone.Set(.43);
        Check(phone is { Level: .43, Now: 6, Sets: 0 }, "A value within the same step moved the phone, or was not kept");
        phone.Set(.5);
        Check(phone is { Level: .5, Now: 8, Sets: 1 }, "The nearest step was not taken");
        phone.Now = 9;
        Check(phone.Level == .6, "The phone's own button did not count");
        phone.Now = 8;
        Check(phone.Level == .5, "Back on the step that was asked for, the phone named another value");
        phone.Set(.01);
        Check(phone is { Level: .01, Now: 1 }, "A quiet phone went silent");
        phone.Set(0);
        Check(phone is { Level: 0, Now: 0 }, "A phone could not be muted");
        phone.Set(double.NaN); phone.Set(7);
        Check(phone is { Level: 1, Now: 15 }, "A volume outside its range was not held back");
        phone.Refuses = true; phone.Set(.2);
        Check(phone is { Level: 1, Now: 15 }, "A volume the phone refused was reported as set");
        phone.Most = 0; phone.Set(.5);
        Check(phone is { Level: null, Now: 15 }, "A fixed volume was offered");
    }

    /// <summary>A phone with fifteen steps.</summary>
    private sealed class Phone : PhoneVolume
    {
        public int Now = 6, Most = 15, Sets;
        public bool Refuses;
        protected override int Steps => Most;
        protected override int Step { get => Now; set { if (Refuses) return; Now = value; Sets++; } }
    }

    private static async Task ReportsAsync(MusicSession session, List<JsonElement> reports, Action knowsBackground)
    {
        string[] Accepts() => reports[^1].GetProperty("accepts").EnumerateArray().Select(entry => entry.GetString()!).ToArray();
        await session.ReportPlaybackActivityAsync(false, 0, status: "paused", volume: .4);
        Check(reports[^1].GetProperty("volume").GetDouble() == .4 && Accepts().SequenceEqual(["volume", "shuffle", "repeat", "stop"]), "A computer did not tell its volume and what it takes");
        var sent = reports.Count;
        await session.ReportPlaybackActivityAsync(false, 0, status: "paused", volume: .5);
        Check(reports.Count == sent, "Every step of a dragged slider was reported");
        await Task.Delay(1100);
        session.IdleHeartbeatSeconds = 10;
        Check(session.NextCheckIn.TotalSeconds is > 5 and < 9, "An idle device counted its ten seconds from the tick, so it could be gone from the list for a moment");
        session.IdleHeartbeatSeconds = 1;
        Check(session.NextCheckIn.TotalSeconds == 1, "A check-in that is due now asked for another one right after it");
        session.IdleHeartbeatSeconds = 5;
        await session.ReportPlaybackActivityAsync(false, 0, status: "paused", volume: .6);
        Check(reports.Count == sent + 1 && reports[^1].GetProperty("volume").GetDouble() == .6, "A new volume waited for the regular check-in");
        await session.ReportPlaybackActivityAsync(false, 0, status: "paused", force: true);
        Check(!reports[^1].TryGetProperty("volume", out _) && Accepts().SequenceEqual(["shuffle", "repeat", "stop"]), "An iPhone told a volume or offered to change it");

        // The window goes behind others: only a server that knows such devices hears from it, and learns that nobody is looking.
        bool Told(string what) => reports[^1].TryGetProperty(what, out var flag) && flag.GetBoolean();
        bool Behind() => Told("in_background");
        Task Report() => session.ReportPlaybackActivityAsync(false, 0, status: "paused", force: true);
        sent = reports.Count;
        session.UiActive = false;
        await Report();
        Check(!session.StaysReachable && reports.Count == sent, "A computer in the background reported to a server that would show the person as online");
        session.UiActive = true; knowsBackground();
        await Report();
        Check(session.StaysReachable && !Behind() && !Told("resting"), "A window in front counts as one in the background");
        session.UiActive = false;
        await Report();
        Check(reports.Count == sent + 2 && Behind() && Told("resting"), "A computer in the background left the device list, or offered its song to the others");
        session.AwaitPlay();
        await Report();
        Check(reports.Count == sent + 3 && Behind() && !Told("resting"), "The device that paused a computer cannot go on from there");
        session.AwaitPlay(0);
        session.MeteredNetwork = true;
        await Report();
        Check(!session.StaysReachable && reports.Count == sent + 3, "A computer in the background used a metered network");
        await QuietAsync(session, reports);
        session.MeteredNetwork = false; session.UiActive = true;
    }

    // In the background, on a network that keeps a computer quiet: a phone behaves the same on every network.
    private static async Task QuietAsync(MusicSession session, List<JsonElement> reports)
    {
        Task Report(bool playing) => session.ReportPlaybackActivityAsync(playing, 5, status: playing ? "playing" : "paused", force: true);
        string Status() => reports[^1].GetProperty("status").GetString()!;
        await Report(true);
        var sent = reports.Count;
        Check(Status() == "playing" && session.OwesReport, "Music in the background was not reported");
        await Report(false); await Report(false);
        Check(reports.Count == sent + 1 && Status() == "paused" && !session.OwesReport, "A pause in the background has to be reported once");
        Check(!reports[^1].TryGetProperty("resting", out _), "The others did not see the pause of a phone in the background");
        session.AcknowledgePlaybackCommand("0123456789abcdef");
        Check(session.OwesReport, "An answer to another device's pause was held back");
        await Report(false); await Report(false);
        Check(reports.Count == sent + 2 && reports[^1].GetProperty("acks")[0].GetString() == "0123456789abcdef", "An answer to another device's pause has to be sent once");

        // Another device paused it: Play can come from there for a while.
        session.AwaitPlay(.01);
        await Report(false);
        Check(session.StaysReachable && reports.Count == sent + 3, "A device that another one paused left the list");
        await Task.Delay(700);
        await Report(false);
        Check(!session.StaysReachable && reports.Count == sent + 3, "A paused device stayed reachable for ever");
        session.AwaitPlay(); Check(session.StaysReachable, "The usual time to wait for Play is over at once");
        session.AwaitPlay(0); Check(!session.StaysReachable, "A stopped device went on waiting for Play");
    }

    // Whose song stands in the bar of an idle device.
    private static void Shown()
    {
        PlaybackDevice own = new() { Id = new('a', 32), This = true, Track = new() { Id = "abcdefghijk" }, QueueRevision = 1, Status = "paused" },
            other = own with { Id = There, This = false }, third = own with { Id = new('c', 32), This = false };
        string? Found(string? shown, params PlaybackDevice[] devices) => PlaybackDevicePoll.FindRemoteSource([own, .. devices], shown)?.Id;
        Check(Found(null, other) is null, "Two apps that have played nothing showed each other's song");
        Check(Found(null, other with { Active = true }) == There, "The device that played last is not shown while it is paused");
        Check(Found(null, other with { Status = "playing" }) == There && Found(null, other with { Status = "buffering" }) == There,
            "Music that plays while the server was restarted is not shown");
        Check(Found(There, other) == There, "After a restart of the server, a pause from here took the bar away");
        Check(Found(There, other, third with { Active = true }) == third.Id, "The bar stayed with a device after another one took over");
        Check(Found(There, other with { Active = true, Track = null }) is null, "A stopped device is still shown");
        Check(PlaybackDevicePoll.FindRemoteSource([own with { Active = true }, other with { Status = "playing" }], There) is null, "The device that played last shows another one");
    }

    // A press the server took: the device collects it, or the person hears that it did not arrive.
    private static void Arrivals(MusicSession session)
    {
        var clock = new Clock(); var controls = new RemoteControls(session, clock); var lost = new List<string>();
        controls.Lost += lost.Add;
        PlaybackDevice phone = new() { Id = There, Name = "Kit's phone", Kind = "android" }, waits = phone with { Waiting = true };
        void Press() { lost.Clear(); controls.Observe([phone]); controls.Sent(There); }
        void Later(double seconds, params PlaybackDevice[] devices) { clock.Pass(seconds); controls.Observe(devices); }

        Press(); Later(0, waits); Later(.5, waits); Later(4, phone); Later(14, phone); Later(3);
        Check(lost.Count == 0, "A press that was collected counts as lost when the device leaves later");
        Press(); Later(.5, waits); Later(8, waits); Later(4);
        Check(lost.SequenceEqual(["Kit's phone"]), "A device that left with a press waiting said nothing");
        Press(); Later(0);
        Check(lost.Count == 1, "A device that left right after the press said nothing");
        Press(); Later(5, waits); Later(6, waits);
        Check(lost.Count == 0, "A press was given up before the second check-in");
        Later(2, waits); Later(1, waits);
        Check(lost.Count == 1, "A press that nobody collects has to be told once");
        Press(); Later(.2, phone); Later(1, waits); Later(9);
        Check(lost.Count == 1, "An answer from before the press counts as collected");
        Press(); Later(.5, waits); Later(60);
        Check(lost.Count == 0, "Nobody looked for a minute, and the press counts as lost");
        controls.Sent("unknown"); controls.Observe([phone]);
        Check(lost.Count == 0, "A device without a name was reported");
    }

    private static async Task ChoicesAsync(MusicSession session, List<JsonElement> pressed, Action<Func<Task<HttpResponseMessage>>> answer)
    {
        var clock = new Clock();
        var controls = new RemoteControls(session, clock);
        var told = 0; var arrived = 0;
        controls.Changed += () => told++;
        session.RemotePressed += _ => arrived++;
        var device = new PlaybackDevice { Id = There, Kind = "windows", Volume = .4, Shuffle = false, RepeatMode = "off", Status = "paused", Position = 30,
            Track = new() { Id = "abcdefghijk" }, Accepts = ["volume", "shuffle", "repeat", "stop"] };
        JsonElement Value(int index = -1) => pressed[index < 0 ? pressed.Count - 1 : index].GetProperty("value");
        string Action() => pressed[^1].GetProperty("action").GetString()!;

        Check(await controls.ToggleShuffleAsync(device) && Action() == "shuffle" && Value().GetBoolean() && pressed[^1].GetProperty("to").GetString() == There
            && pressed[^1].GetProperty("from").GetString() == session.DeviceId, "The shuffle press lost its value or its devices");
        Check(controls.Shown(device).Shuffle == true && told == 1 && arrived == 1, "A choice did not show at once");
        controls.Observe([device]);
        Check(controls.Shown(device).Shuffle == true, "A report from before the press took the choice back");
        clock.Pass(2); controls.Observe([device]);
        Check(controls.Shown(device).Shuffle == true, "A choice did not hold until the device reported it");
        controls.Observe([device with { Shuffle = true }]);
        Check(controls.Shown(device).Shuffle == false, "A reported choice went on covering the device's own state");
        // It arrives at once, and somebody there takes it back right away.
        await controls.ToggleShuffleAsync(device);
        controls.Observe([device with { Shuffle = true }]);
        controls.Observe([device]);
        Check(controls.Shown(device).Shuffle == true, "A choice flickered in its first second");
        clock.Pass(2); controls.Observe([device]);
        Check(controls.Shown(device).Shuffle == false, "A choice covered what somebody changed on the device after it");
        // Changed again there before anybody looked here: the device has the press, and has said something else since.
        await controls.ToggleShuffleAsync(device);
        clock.Pass(4); controls.Observe([device with { Age = 3.5, Waiting = true }]);
        controls.Observe([device with { Age = 4.5 }]);
        Check(controls.Shown(device).Shuffle == true, "A device that has not collected the press, or not checked in since, took it back");
        controls.Observe([device with { Age = .5 }]);
        Check(controls.Shown(device).Shuffle == true, "The check-in that collected the press counted as its answer");
        clock.Pass(3); controls.Observe([device with { Age = 3.5 }]);
        Check(controls.Shown(device).Shuffle == false, "A choice covered what the device had been saying for three seconds");
        // Back to what it was, before the first press was reported: that report proves nothing.
        await controls.ToggleShuffleAsync(device); await controls.ToggleShuffleAsync(device);
        controls.Observe([device]);
        clock.Pass(2); controls.Observe([device with { Shuffle = true }]);
        Check(controls.Shown(device with { Shuffle = true }).Shuffle == false, "A report from before two quick presses ended the second one");
        controls.Observe([device]);
        await controls.ToggleRepeatAsync(device);
        await controls.ToggleRepeatAsync(device);
        Check(Value().GetString() == "one" && controls.Shown(device).RepeatMode == "one", "Two quick presses on repeat chose the same twice");
        clock.Pass(13); controls.Observe([device]);
        Check(controls.Shown(device).RepeatMode == "off", "A choice the device never took stayed on the screen");

        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        answer(async () => { await gate.Task; return Json(new { ok = true }); });
        var before = pressed.Count;
        var first = controls.SetVolumeAsync(device, .5);
        foreach (var volume in new[] { .6, .7, .8 }) Check(await controls.SetVolumeAsync(device, volume), "A step of the slider waited for the request before it");
        Check(pressed.Count == before + 1 && controls.Shown(device).Volume == .8, "Each step of the slider sent its own request");
        clock.Pass(20); controls.Observe([device]);
        Check(controls.Shown(device).Volume == .8, "A choice was let go while its request was under way");
        gate.SetResult();
        Check(await first && pressed.Count == before + 2 && Value().GetDouble() == .8, "The last value of the slider was not the one that counts");
        await controls.ToggleMuteAsync(device);
        Check(Value().GetDouble() == 0 && controls.Shown(device).Volume == 0, "Mute did not silence the device");
        await controls.ToggleMuteAsync(device);
        Check(Value().GetDouble() == .8, "Unmute did not go back to the volume before");

        Check(await controls.SetPlayingAsync(device, true, 42) && Action() == "play" && controls.Shown(device) is { IsPlaying: true, Position: 42 }, "Play did not show from its position");
        clock.Pass(2); controls.Observe([device with { Status = "playing", Playing = true }]);
        Check(await controls.StopAsync(device) && Action() == "stop" && controls.Shown(device).Track is null, "A stopped device still shows its song");
        clock.Pass(2); controls.Observe([]);
        Check(controls.Shown(device).Track is not null, "A device that left kept its choices");

        told = arrived = 0;
        answer(() => throw new HttpRequestException("offline"));
        Check(!await controls.ToggleShuffleAsync(device) && controls.Shown(device).Shuffle == false && told == 2 && arrived == 0, "A press that did not arrive was not taken back");
        answer(() => Task.FromResult(new HttpResponseMessage(HttpStatusCode.Conflict)));
        Check(!await controls.SetVolumeAsync(device, .2) && controls.Shown(device).Volume == .4, "A refused volume stayed on the screen");
        answer(() => Task.FromResult(Json(new { ok = true })));
    }

    private static async Task BellAsync(MusicSession session, Queue<Func<HttpResponseMessage>> waits)
    {
        var checkIns = 0;
        Task CheckIn() { checkIns++; return Task.CompletedTask; }
        session.PlaybackCheckInRequested += CheckIn;
        static HttpResponseMessage Offline() => throw new HttpRequestException("offline");
        Func<HttpResponseMessage>[] answers = [() => Json(new { ring = true, full = false }), () => Json(new { ring = false, full = false }), () => Json(new { ring = false, full = true }),
            () => new(HttpStatusCode.NotFound), Offline, Offline, Offline, Offline, Offline, Offline, Offline, () => new(HttpStatusCode.BadGateway), () => Json(new { ring = true, full = false }), Offline];
        foreach (var entry in answers) waits.Enqueue(entry);
        var pauses = new List<double>();
        var rested = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var bell = new PlaybackBell(session, (pause, token) =>
        {
            pauses.Add(pause.TotalSeconds);
            if (waits.Count > 0 && pauses.Count < 30) return Task.CompletedTask;
            rested.TrySetResult();
            return Task.Delay(Timeout.Infinite, token);
        });
        bell.Listen(true); bell.Listen(true);
        await rested.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Check(pauses.SequenceEqual([.25, 2, 60, 600, 2, 4, 8, 16, 32, 60, 60, 60, .25, 2]), "The open request came back too fast or too slowly: " + string.Join(", ", pauses));
        Check(checkIns == 2, "A ring did not collect the press");
        Check(session.Connected && !session.ReconnectingToServer, "A lost open request started a reconnect");
        bell.Listen(false);
        rested = new(TaskCreationOptions.RunContinuationsAsynchronously);
        waits.Enqueue(() => Json(new { ring = true, full = false }));
        bell.Listen(true);
        await rested.Task.WaitAsync(TimeSpan.FromSeconds(10));
        Check(checkIns == 3, "The open request did not start again");
        bell.Listen(false);
        session.PlaybackCheckInRequested -= CheckIn;
    }

    private static async Task PollAsync(MusicSession session, Func<int> looks)
    {
        var controls = new RemoteControls(session);
        var poll = new PlaybackDevicePoll(session, controls);
        PlaybackDevice? seen = null;
        void Watch(List<PlaybackDevice> devices) => seen = devices.Single();
        async Task<bool> Until(Func<bool> met, double seconds)
        {
            for (var left = seconds; left > 0 && !met(); left -= .02) await Task.Delay(20);
            return met();
        }
        poll.Watch(Watch);
        Check(await Until(() => seen is { Volume: .4 }, 2), "The devices were not looked up");
        await controls.SetVolumeAsync(seen!, .9);
        Check(seen!.Volume == .9, "The screens were not told about a choice at once");
        var start = looks();
        // A press asks for the new state now and twice a second, not after the usual four seconds.
        Check(await Until(() => looks() >= start + 2, 2.5), "The new state was looked up at the usual pace");
        poll.Unwatch(Watch);
    }
}
