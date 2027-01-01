using System.Globalization;
using System.Net;
using System.Reflection;
using System.Text;
using System.Text.Json;
using FamilyHub.App.Services;
using FamilyHub.Client.Core;
using Microsoft.Extensions.FileProviders;
using Microsoft.Maui.Storage;
using HarmonyLib;
using Microsoft.Maui.ApplicationModel;

if (Environment.GetEnvironmentVariable("POPUP_CULTURE") is { Length: > 0 } culture)
    CultureInfo.DefaultThreadCurrentCulture = CultureInfo.GetCultureInfo(culture);

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseStaticWebAssets();
builder.Logging.SetMinimumLevel(LogLevel.Warning);
var checkout = new DirectoryInfo(builder.Environment.ContentRootPath);
while (checkout is not null && !Directory.Exists(Path.Combine(checkout.FullName, "music_web")))
    checkout = checkout.Parent;
var repo = checkout?.FullName ?? throw new InvalidOperationException("Run the fixture inside the FamilyHub checkout.");
var feedbackDrafts = Path.Combine(repo, ".local", "popup-feedback-drafts", Guid.NewGuid().ToString("N"));
builder.Services.AddRazorComponents().AddInteractiveServerComponents(options => { options.DetailedErrors = true; options.DisconnectedCircuitMaxRetained = 0; })
    .AddHubOptions(options => options.MaximumReceiveMessageSize = 24 * 1024 * 1024);
builder.Services.AddSingleton(new AppStrings(Environment.GetEnvironmentVariable("FAMILYHUB_LANGUAGE") ?? "en"));
builder.Services.AddSingleton<Microsoft.Extensions.Localization.IStringLocalizer>(services => services.GetRequiredService<AppStrings>());
builder.Services.AddScoped<MusicSession>(_ => MakeSession(repo));
var wordFamiliesClock = new WordFamiliesClock();
builder.Services.AddSingleton<TimeProvider>(wordFamiliesClock);
builder.Services.AddScoped(_ => new FixtureDeck());
builder.Services.AddSingleton(new FeedbackDrafts(feedbackDrafts));
builder.Services.AddSingleton(_ => new PublicAppReleases(new HttpClient(new FixtureApi([]))));
builder.Services.AddScoped(service => {
    var player = new MusicPlayer(service.GetRequiredService<MusicSession>());
    typeof(MusicPlayer).GetMethod("AttachDecks", BindingFlags.Instance | BindingFlags.NonPublic)!
        .Invoke(player, new object?[] { service.GetRequiredService<FixtureDeck>(), FixtureApi.PlaybackServer is null ? null : new FixtureDeck() });
    if (FixtureApi.Startup == "outage-lyrics")
        typeof(MusicPlayer).GetProperty("Current")!.SetValue(player, service.GetRequiredService<MusicSession>().Library[0]);
    if (FixtureApi.Startup == "better-quality")
        typeof(MusicPlayer).GetProperty("Current")!.SetValue(player, service.GetRequiredService<MusicSession>().Library[1]);
    return player;
});
builder.Services.AddSingleton<PerformanceReporter>();
builder.Services.AddScoped<ListenTogether>();
builder.Services.AddSingleton<IPlaceFinder, MusicPopupHost.PlaceFixture>();
builder.Services.AddScoped<UploadQueue>();
builder.Services.AddScoped<MovieSaves>();
builder.Services.AddScoped<PlaylistSaves>();
builder.Services.AddScoped<PlaybackConnection>();
builder.Services.AddScoped<RemoteControls>();
builder.Services.AddScoped<PlaybackDevicePoll>();
builder.Services.AddScoped<PlaybackBell>();
builder.Services.AddScoped<PlaybackLink>();
if (PlatformStubs.Kind == "android") builder.Services.AddSingleton<PhoneVolume, MusicPopupHost.PhoneVolumeFixture>();
builder.Services.AddScoped<MusicPopupHost.FitnessFixture>();
builder.Services.AddSingleton<IBeepClock>(new RealBeepClock(60));
builder.Services.AddScoped<ITreadmillTransport>(services => services.GetRequiredService<MusicPopupHost.FitnessFixture>());
builder.Services.AddScoped(services => new TreadmillSession(services.GetRequiredService<ITreadmillTransport>(), TimeSpan.FromMilliseconds(600)));
builder.Services.AddScoped<IHeartRateTransport, MusicPopupHost.HeartRateFixture>();
builder.Services.AddScoped(services => new HeartRateSession(services.GetRequiredService<IHeartRateTransport>()));
builder.Services.AddScoped(_ => MusicPopupHost.HealthStoreFixture.Find()!);
typeof(Preferences).GetFields(BindingFlags.Static | BindingFlags.NonPublic)
    .Single(f => f.FieldType == typeof(IPreferences)).SetValue(null, new MemoryPreferences());
typeof(SecureStorage).GetFields(BindingFlags.Static | BindingFlags.NonPublic)
    .Single(f => f.FieldType == typeof(ISecureStorage)).SetValue(null, new MemorySecureStorage());
typeof(Launcher).GetFields(BindingFlags.Static | BindingFlags.NonPublic)
    .Single(f => f.FieldType == typeof(ILauncher)).SetValue(null, new FixtureLauncher());
typeof(Microsoft.Maui.ApplicationModel.DataTransfer.Clipboard).GetFields(BindingFlags.Static | BindingFlags.NonPublic)
    .Single(f => f.FieldType == typeof(Microsoft.Maui.ApplicationModel.DataTransfer.IClipboard)).SetValue(null, new FixtureClipboard());
var patcher = new Harmony("familyhub.fixture");
// Tests choose songs through the page's file field; the system picker only exists in the app.
FamilyHub.App.LocalAudioFolderPicker.NativeFiles = false;
patcher.Patch(AccessTools.PropertyGetter(typeof(MainThread), "PlatformIsMainThread"), prefix: new HarmonyMethod(typeof(PlatformStubs), nameof(PlatformStubs.OnMainThread)));
patcher.Patch(AccessTools.Method(typeof(MusicPlayer), "PrepareFile"), prefix: new HarmonyMethod(typeof(PlatformStubs), nameof(PlatformStubs.CachedFile)));
patcher.Patch(AccessTools.Method(typeof(MusicSession), "OfflineError"), prefix: new HarmonyMethod(typeof(PlatformStubs), nameof(PlatformStubs.LogOfflineError)));
patcher.Patch(AccessTools.PropertyGetter(typeof(MusicSession), "DeviceName"), prefix: new HarmonyMethod(typeof(PlatformStubs), nameof(PlatformStubs.DeviceName)));
// DEVICE_KIND: this host is a phone, or another computer, next to other hosts on one PLAYBACK_SERVER.
if (PlatformStubs.Kind is not null)
{
    patcher.Patch(AccessTools.PropertyGetter(typeof(MusicSession), "DeviceKind"), prefix: new HarmonyMethod(typeof(PlatformStubs), nameof(PlatformStubs.DeviceKind)));
    patcher.Patch(AccessTools.PropertyGetter(typeof(MusicPlayer), "KeepsOwnVolume"), prefix: new HarmonyMethod(typeof(PlatformStubs), nameof(PlatformStubs.KeepsOwnVolume)));
}
patcher.Patch(AccessTools.Method(typeof(AudioOutputs), nameof(AudioOutputs.ListAsync)), prefix: new HarmonyMethod(typeof(PlatformStubs), nameof(PlatformStubs.ListAudioOutputs)));
patcher.Patch(AccessTools.Method(typeof(RecipeDelivery), nameof(RecipeDelivery.FileAsync)), prefix: new HarmonyMethod(typeof(MusicPopupHost.GroceriesFixture), nameof(MusicPopupHost.GroceriesFixture.KeepFile)));
patcher.Patch(AccessTools.Method(typeof(RecipeDelivery), nameof(RecipeDelivery.TextAsync)), prefix: new HarmonyMethod(typeof(MusicPopupHost.GroceriesFixture), nameof(MusicPopupHost.GroceriesFixture.KeepText)));
patcher.Patch(AccessTools.Method(typeof(FamilyHubApi), "DefaultHandler"), prefix: new HarmonyMethod(typeof(PlatformStubs), nameof(PlatformStubs.DefaultHttpHandler)));
var app = builder.Build();

app.MapGet("/strings.hu.json", () => Results.Json(new AppStrings("hu").GetAllStrings(false)
    .ToDictionary(entry => entry.Name, entry => entry.Value)));
app.UseStaticFiles(new StaticFileOptions { RequestPath = "/arcade", FileProvider = new PhysicalFileProvider(Path.Combine(repo, "games_site", "public")) });
foreach (var folder in new[] { "clients/FamilyHub.App/wwwroot", "music_web/static" })
    app.UseStaticFiles(new StaticFileOptions { FileProvider = new PhysicalFileProvider(folder.StartsWith("clients") && Environment.GetEnvironmentVariable("POPUP_BASELINE_ASSETS") is { } assets ? assets : Path.Combine(repo, folder)) });
app.UseAntiforgery();
app.MapGet("/api/movies/collections", () => Results.Text(MovieCollectionsFixture.Collections, "application/json"));
app.MapPost("/fixture/native-back", async () => await (BackNavigation.Handler?.Invoke() ?? Task.FromResult(false)));
app.MapGet("/fixture/navigation-discovery-requests", () => Volatile.Read(ref FixtureApi.NavigationDiscoveryRequests));
app.MapGet("/fixture/better-quality", BetterQualityFixture.Counts);
app.MapGet("/fixture/quickplay-requests", () => QuickPlayFixture.Requests.ToArray());
app.MapPost("/fixture/better-quality/{state}", BetterQualityFixture.State);
app.MapPost("/fixture/better-quality-visible/{visible:bool}", BetterQualityFixture.SetVisible);
app.MapPost("/fixture/listening-request/{show:bool}", (bool show) => FixtureApi.ListenRequest = show);
app.MapPost("/fixture/remote-playing/{show:bool}", (bool show) => FixtureApi.RemotePlaying = show);
// A shared recipe: what was handed over, a save that fails, the photo that the pictures are, and a recipe with its guide.
app.MapGet("/fixture/recipe-share/file", () => Results.Bytes(MusicPopupHost.GroceriesFixture.SharedFile, "application/octet-stream", MusicPopupHost.GroceriesFixture.SharedName));
app.MapGet("/fixture/recipe-share/text", () => Results.Text(MusicPopupHost.GroceriesFixture.SharedText));
app.MapPost("/fixture/recipe-share/fail/{on}", (bool on) => { MusicPopupHost.GroceriesFixture.ShareFails = on; });
app.MapPost("/fixture/recipe-share/photo", async (HttpRequest request) => { using var kept = new MemoryStream(); await request.Body.CopyToAsync(kept); MusicPopupHost.GroceriesFixture.DishPhoto = kept.ToArray(); });
app.MapPost("/fixture/recipe-share/recipe", async (HttpRequest request) => { using var reader = new StreamReader(request.Body); MusicPopupHost.GroceriesFixture.AddRecipe(await reader.ReadToEndAsync()); });
app.MapPost("/fixture/groceries/line/{state}", (string state) => { MusicPopupHost.GroceriesFixture.NoLine = state == "off"; return Results.Ok(); });
app.MapPost("/fixture/groceries/june/{what}", (string what) => { MusicPopupHost.GroceriesFixture.June(what); return Results.Ok(); });
app.MapPost("/fixture/place/{state}", (string state) => { MusicPopupHost.PlaceFixture.State = state; return Results.Ok(); });
app.MapGet("/fixture/groceries/counts", () => MusicPopupHost.GroceriesFixture.Counts);
app.MapPost("/fixture/plan/{state}", (string state) => { MusicPopupHost.GroceriesFixture.PlanState(state); return Results.Ok(); });
app.MapPost("/fixture/food/{state}", (string state) => { MusicPopupHost.FoodFixture.Reset(state); return Results.Ok(); });
app.MapGet("/fixture/food/entries", () => MusicPopupHost.FoodFixture.Written());
app.MapPost("/fixture/groceries/{state}", (string state) => { MusicPopupHost.GroceriesFixture.Reset(state); return Results.Ok(); });
app.MapPost("/fixture/startup/{scenario}", (string scenario) =>
{
    FixtureApi.SimilarRelease = new(TaskCreationOptions.RunContinuationsAsynchronously);
    FixtureApi.SimilarSeeds.Clear();
    FixtureApi.PlaylistStep = 0;
    FixtureApi.WordleWatchCalls = 0;
    FixtureApi.PlaylistPaused = false;
    FixtureApi.BlockPlaybackDiagnostics = false;
    FixtureApi.PlaybackDiagnostics.Clear();
    FixtureApi.AlbumLookups = 0;
    Interlocked.Exchange(ref FixtureApi.NavigationDiscoveryRequests, 0);
    FixtureApi.Online = FixtureApi.DefaultOnline;
    Interlocked.Exchange(ref FixtureApi.OnlineRequests, 0);
    Interlocked.Exchange(ref FixtureApi.WordleRecapClaimed, 0);
    Interlocked.Exchange(ref FixtureApi.WordleExplanationCalls, 0);
    Interlocked.Exchange(ref FixtureApi.UpdateChecks, 0);
    Interlocked.Exchange(ref FixtureApi.PublicUpdateRequests, 0);
    FixtureLauncher.LastAddress = null;
    FixtureApi.Startup = scenario;
});
app.MapPost("/fixture/movie-server-restart", () => { MovieCollectionsFixture.Sessions = 0; return ++MovieCollectionsFixture.Ticket; });
app.MapGet("/fixture/movie-sessions", () => MovieCollectionsFixture.Sessions);
app.MapGet("/fixture/update-check", () => new {
    Count = Volatile.Read(ref FixtureApi.UpdateChecks),
    PublicRequests = Volatile.Read(ref FixtureApi.PublicUpdateRequests),
    FixtureLauncher.LastAddress
});
app.MapPost("/fixture/server-health/{state}", (string state) => FixtureApi.HealthState = state);
app.MapPost("/fixture/online", async (HttpRequest request) => { using var reader = new StreamReader(request.Body); FixtureApi.Online = await reader.ReadToEndAsync(); });
app.MapGet("/fixture/online-requests", () => Volatile.Read(ref FixtureApi.OnlineRequests));
// The app's own reconnecting and restart messages, on the page that is open.
app.MapPost("/fixture/server-status/{state}", (string state) =>
{
    if (FixtureApi.LatestSession is not { } session) return;
    const System.Reflection.BindingFlags own = System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic;
    typeof(MusicSession).GetField("reconnectUntil", own)!.SetValue(session, state == "reconnecting" ? Environment.TickCount64 + 600_000 : null);
    typeof(MusicSession).GetField("restartAnnounced", own)!.SetValue(session, state == "restart");
    typeof(MusicSession).GetProperty("Connected")!.SetValue(session, state != "reconnecting");
    ((Action?)typeof(MusicSession).GetField("Changed", own)!.GetValue(session))?.Invoke();
});
app.MapPost("/fixture/outage/{state}", (string state) => { FixtureApi.Outage = state; });
app.MapPost("/fixture/fitness/api/{state}", (string state) => { MusicPopupHost.FitnessStoreFixture.Fail = state == "fail"; });
app.MapPost("/fixture/fitness/reset", () => MusicPopupHost.FitnessStoreFixture.Reset());
app.MapGet("/fixture/fitness/list/{kind}", (string kind) => Results.Text(MusicPopupHost.FitnessStoreFixture.List(kind).ToJsonString(), "application/json"));
// Saved games of one kind (wordfamilies-...), so each browser profile starts on a fresh puzzle.
// Shared puzzles: what the share button copied, and a link opening the app as Android, iOS or Windows would hand it over.
app.MapGet("/fixture/clipboard", () => Results.Text(FixtureClipboard.Text ?? ""));
app.MapGet("/fixture/wordle-random-query", () => Results.Text(FixtureClipboard.RandomQuery));
app.MapPost("/fixture/game-link", (string url) => Results.Json(FamilyHub.App.Services.GameLinks.Receive(url)));
app.MapPost("/fixture/clipboard", (string text) => { FixtureClipboard.Text = text; });
// The family inbox: a puzzle another profile sent here, what this profile sent, and a fresh start.
app.MapPost("/fixture/game-inbox/{game}", (string game, string puzzle, string from, string name) => MusicPopupHost.GameInboxFixture.Add(game, puzzle, from, name));
app.MapPost("/fixture/next-user/{user}", (string user) => { FixtureApi.NextUser = user; });
app.MapPost("/fixture/together/cut/{on}", (bool on) => { MusicPopupHost.SudokuTogetherFixture.Cut = on; });
app.MapGet("/fixture/game-inbox/sent", () => MusicPopupHost.GameInboxFixture.SentPuzzles());
app.MapPost("/fixture/game-inbox/reset", () => MusicPopupHost.GameInboxFixture.Reset());
app.MapPost("/fixture/preferences/forget/{prefix}", (string prefix) => ((MemoryPreferences)Preferences.Default).RemovePrefix(prefix));
// Change only the test clock to exercise the midnight rollover and date-specific puzzles.
app.MapPost("/fixture/word-families/time", (DateTimeOffset utc) => wordFamiliesClock.Set(utc));
app.MapGet("/fixture/word-families/today", () => FamilyHub.Client.Core.WordFamilies.Daily(DateOnly.FromDateTime(
    TimeZoneInfo.ConvertTime(wordFamiliesClock.GetUtcNow(), TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest")).DateTime)).Groups);
// Shapes: one solution of today's board. For each piece: its turn and flip, the board square it is held by, its first square, and every square it covers.
// The day's board at the weekday's level, which the screen opens first.
FamilyHub.Client.Core.ShapesPuzzle ShapesBoard(int daysAgo) => FamilyHub.Client.Core.Shapes.Featured(DateOnly.FromDateTime(
    TimeZoneInfo.ConvertTime(wordFamiliesClock.GetUtcNow(), TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest")).DateTime).AddDays(-daysAgo));
app.MapGet("/fixture/shapes/today", () =>
{
    var puzzle = ShapesBoard(0);
    var answer = FamilyHub.Client.Core.ShapesSolver.Solve(puzzle)!;
    object Laid(FamilyHub.Client.Core.Placement[] way) => way.Select((at, piece) =>
    {
        var held = puzzle.Pieces[piece].Held(at.Orientation);
        var cells = puzzle.Pieces[piece].Oriented(at.Orientation).Select(cell => new[] { cell.Row + at.Row, cell.Column + at.Column }).ToArray();
        var dot = puzzle.Pieces[piece].DotAt(at.Orientation) is { } on ? new[] { on.Row + at.Row, on.Column + at.Column } : null;
        return new { at.Orientation, Held = new[] { held.Row + at.Row, held.Column + at.Column }, First = cells[0], Cells = cells, Dot = dot };
    });
    // On a board with rings: every piece down, but a ring still empty.
    bool Loose(FamilyHub.Client.Core.Placement[] way)
    {
        var game = new FamilyHub.Client.Core.ShapesGame(puzzle, true);
        for (var piece = 0; piece < way.Length; piece++) game.Place(piece, way[piece]);
        return game is { Full: true, Solved: false };
    }
    var plain = puzzle with { Pieces = [.. puzzle.Pieces.Select(piece => piece with { Dot = null })], Blocked = [.. puzzle.Blocked, .. puzzle.Rings], Rings = [] };
    return new
    {
        puzzle.Rows, puzzle.Columns, Level = puzzle.Level.ToString(), Blocked = puzzle.Blocked.Select(cell => new[] { cell.Row, cell.Column }), Rings = puzzle.Rings.Select(cell => new[] { cell.Row, cell.Column }),
        Pieces = Laid(answer), Loose = puzzle.Rings.Count > 0 && FamilyHub.Client.Core.ShapesSolver.Solutions(plain, 40).FirstOrDefault(Loose) is { } loose ? Laid(loose) : null,
        // On a board with numbers: every piece down and the rings filled, but a number wrong.
        Numbers = puzzle.Blocked.Where(puzzle.Numbers.ContainsKey).OrderBy(cell => cell.Row).ThenBy(cell => cell.Column).Select(cell => new { At = new[] { cell.Row, cell.Column }, Count = puzzle.Numbers[cell] }),
        Miscounted = puzzle.Numbers.Count > 0 ? Laid(FamilyHub.Client.Core.ShapesSolver.Solutions(puzzle with { Numbers = new Dictionary<FamilyHub.Client.Core.Square, int>() }, 40).First(Loose)) : null
    };
});
// A solved board by a family member, last piece first, three seconds a piece. The listener's own ("fixture") goes to the normal results.
app.MapPost("/fixture/shapes/solve/{author}/{daysAgo:int}", (string author, int daysAgo) =>
{
    var game = new FamilyHub.Client.Core.ShapesGame(ShapesBoard(daysAgo), true);
    var answer = FamilyHub.Client.Core.ShapesSolver.Solve(game.Puzzle)!;
    for (var piece = answer.Length - 1; piece >= 0; piece--) game.Place(piece, answer[piece], 3000L * (answer.Length - piece));
    game.ActiveMs = 3000L * answer.Length;
    var result = game.Result(DateTimeOffset.UtcNow.AddDays(-daysAgo));
    var json = "{\"kind\":\"shapes\",\"at\":" + result.At + ",\"data\":" + result.DataJson + "}";
    if (author == "fixture") MusicPopupHost.FitnessStoreFixture.Put(result.Id, json);
    else MusicPopupHost.FitnessStoreFixture.PutFamily(result.Id, author, json);
});
// Topple: today's board and its shortest way, and a board solved that way by a family member.
FamilyHub.Client.Core.ToppleBoard ToppleBoardOf(int daysAgo) => FamilyHub.Client.Core.Topple.Featured(DateOnly.FromDateTime(
    TimeZoneInfo.ConvertTime(wordFamiliesClock.GetUtcNow(), TimeZoneInfo.FindSystemTimeZoneById("Europe/Budapest")).DateTime).AddDays(-daysAgo));
app.MapGet("/fixture/topple/today", () =>
{
    var board = ToppleBoardOf(0);
    var path = FamilyHub.Client.Core.Topple.Solve(board, board.Start)!;
    var game = FamilyHub.Client.Core.ToppleGame.Replay(board, true, FamilyHub.Client.Core.ToppleGame.PathOf(path), 0)!;
    return new
    {
        board.Floor, board.Best, Level = board.Level.ToString(), Start = new[] { board.Start.Row, board.Start.Column, (int)board.Start.Lie }, Path = path.Select(move => (int)move),
        Places = game.Steps.Select(step => new[] { step.At.Row, step.At.Column, (int)step.At.Lie }),
        Fall = FamilyHub.Client.Core.Topple.Moves.Where(move => board.After(board.Start, move) is null).Select(move => (int?)move).FirstOrDefault()
    };
});
app.MapPost("/fixture/topple/solve/{author}/{daysAgo:int}", (string author, int daysAgo) =>
{
    var board = ToppleBoardOf(daysAgo);
    var path = FamilyHub.Client.Core.Topple.Solve(board, board.Start)!;
    var result = FamilyHub.Client.Core.ToppleGame.Replay(board, true, FamilyHub.Client.Core.ToppleGame.PathOf(path), 42000)!.Result(DateTimeOffset.UtcNow.AddDays(-daysAgo)).Pending();
    var json = "{\"kind\":\"topple\",\"at\":" + result.At + ",\"data\":" + result.DataJson + "}";
    if (author == "fixture") MusicPopupHost.FitnessStoreFixture.Put(result.Id, json);
    else MusicPopupHost.FitnessStoreFixture.PutFamily(result.Id, author, json);
});
// Any saved result, and a record photo, for screens that show records.
app.MapPost("/fixture/fitness/entry/{id}", async (string id, HttpRequest request) => MusicPopupHost.FitnessStoreFixture.Put(id, await new StreamReader(request.Body).ReadToEndAsync()));
app.MapPost("/fixture/fitness/photo/{id}", async (string id, HttpRequest request) => { using var memory = new MemoryStream(); await request.Body.CopyToAsync(memory); MusicPopupHost.FitnessStoreFixture.PutPhoto(id, memory.ToArray()); });
app.MapPost("/fixture/fitness/seed/{weighed}", (string weighed) => MusicPopupHost.FitnessStoreFixture.SeedSetup(weighed == "old"));
// A shared workout place and another member's plan days, for the place editor and the workout choice.
app.MapPost("/fixture/fitness/place/{id}", async (string id, HttpRequest request) => MusicPopupHost.FitnessStoreFixture.PutPlace(id, 1700000000, await new StreamReader(request.Body).ReadToEndAsync()));
app.MapPost("/fixture/fitness/family-days/{author}", async (string author, HttpRequest request) => MusicPopupHost.FitnessStoreFixture.PutFamilyDays(author, await new StreamReader(request.Body).ReadToEndAsync()));
app.MapPost("/fixture/fitness/family-workout/{author}/{id}", async (string author, string id, HttpRequest request) => MusicPopupHost.FitnessStoreFixture.PutFamilyWorkout(author, id, await new StreamReader(request.Body).ReadToEndAsync()));
app.MapGet("/fixture/fitness/places", () => Results.Text(MusicPopupHost.FitnessStoreFixture.ListPlaces().ToJsonString(), "application/json"));
// A logged lift a number of days ago, for screens that show recent training.
app.MapPost("/fixture/fitness/lift/{days:int}/{exercise}", (int days, string exercise) => MusicPopupHost.FitnessStoreFixture.Put("lift-" + days + "-" + exercise,
    "{\"kind\":\"lift\",\"at\":" + DateTimeOffset.UtcNow.AddDays(-days).ToUnixTimeSeconds() + ",\"data\":{\"exercise\":\"" + exercise + "\",\"sets\":[{\"kg\":60,\"reps\":5,\"rir\":2,\"warmup\":false}]}}"));
// A weigh-in a number of days ago, for the weigh-in chart.
app.MapPost("/fixture/fitness/weigh/{days:int}/{kg:double}", (int days, double kg) => MusicPopupHost.FitnessStoreFixture.Put("weigh-" + days,
    "{\"kind\":\"weighin\",\"at\":" + DateTimeOffset.UtcNow.AddDays(-days).ToUnixTimeSeconds() + ",\"data\":{\"kg\":" + kg.ToString(System.Globalization.CultureInfo.InvariantCulture) + "}}"));
app.MapPost("/fixture/fitness/mode/{mode}", (string mode) => { MusicPopupHost.FitnessFixture.Mode = mode; });
app.MapPost("/fixture/fitness/lose", () => MusicPopupHost.FitnessFixture.Current?.Lose());
app.MapPost("/fixture/fitness/health", (MusicPopupHost.HealthStoreFixture.State state) => MusicPopupHost.HealthStoreFixture.Set(state));
app.MapGet("/fixture/fitness/health", MusicPopupHost.HealthStoreFixture.Counts);
// The app goes behind another one, or comes back to the front.
app.MapPost("/fixture/window/{place}", (string place) => { if (FixtureApi.LatestSession is { } session) session.UiActive = place == "front"; });
app.MapGet("/fixture/fitness/state", () => MusicPopupHost.FitnessFixture.Current?.State);
MusicPopupHost.WorkoutFixture.Map(app);
MusicPopupHost.CardioFixture.Map(app);
PlaylistAddsFixture.Map(app);
app.MapGet("/fixture/similar-seeds", () => FixtureApi.SimilarSeeds.ToArray());
app.MapPost("/fixture/similar-release", () => FixtureApi.SimilarRelease.TrySetResult());
app.MapPost("/fixture/song-end", () => FixtureDeck.Last?.EndSong());
app.MapPost("/fixture/playlist-step/{step:int}", (int step) => FixtureApi.PlaylistStep = step);
app.MapPost("/fixture/wordle-reset/{seconds:int}", (int seconds) =>
{
    Volatile.Write(ref FixtureApi.WordlePracticeSaved, 0);
    FixtureApi.WordleReset = DateTimeOffset.UtcNow.AddSeconds(Math.Max(1, seconds));
});
app.MapPost("/fixture/wordle-member/{count:int}/{submitted:bool}", (int count, bool submitted) =>
{
    FixtureApi.WordleMember = (count, submitted);
});
app.MapPost("/fixture/special-days/{trouble}", (string trouble) => { MusicPopupHost.SpecialDaysFixture.Trouble = trouble; });
// The phone's Back, the way MainPage hands it to the app. Says whether the app used it.
app.MapPost("/fixture/back", async () => BackNavigation.Handler is { } back && await back());
app.MapGet("/fixture/wordle-activity", () => Results.Text(FixtureApi.WordleActivity, "application/json"));
app.MapGet("/fixture/wordle-explanation-calls", () => Volatile.Read(ref FixtureApi.WordleExplanationCalls));
app.MapGet("/fixture/feedback-submission", () => Results.Text(FixtureApi.FeedbackSubmission, "application/json"));
app.MapGet("/fixture/playback-diagnostics", () => FixtureApi.PlaybackDiagnostics.ToArray());
app.MapGet("/fixture/feedback-draft", () => Results.Json(Directory.Exists(feedbackDrafts) && Directory.EnumerateFiles(feedbackDrafts, "*.json").Any()));

app.MapStaticAssets();
app.MapRazorComponents<MusicPopupHost.Review>().AddInteractiveServerRenderMode();
app.Run(Environment.GetEnvironmentVariable("POPUP_URL") ?? "http://127.0.0.1:38869");

static MusicSession MakeSession(string repo)
{
    var session = FixtureApi.LatestSession = new MusicSession();
    void Set(string name, object value) => typeof(MusicSession).GetProperty(name)!.SetValue(session, value);
    Set("Ready", true);
    Set("Connected", FixtureApi.Startup is not ("update-offline" or "outage-session" or "outage-files" or "outage-connect"));
    Set("MoviesEnabled", true);
    Set("ServerHealthAdmin", FixtureApi.Startup is "health-admin" or "outage-api");
    session.UiActive = true;
    var person = FixtureApi.NextUser;
    Set("User", FixtureApi.Startup == "outage-connect" ? "" : person);
    Set("Profiles", new List<ListenerProfile> { new() { Id = "fixture", Name = "Alex" }, new() { Id = "june", Name = "June" } });
    if (FixtureApi.Startup == "together")
        Set("Profiles", new List<ListenerProfile> { new() { Id = "fixture", Name = "Alex" }, new() { Id = "june", Name = "June", Color = "#f2a48c" }, new() { Id = "kit", Name = "Kit", Color = "#9ed3b0" }, new() { Id = "grandma", Name = "Grandma from the lake house", Color = "#d9b3ff" } });
    // The largest family there can be, with a name that does not fit its row.
    if (FixtureApi.Startup == "playlist-access")
        Set("Profiles", new[] { "Alex", "June", "Nell", "Zoe", "Grandma from the lake house by the old mill", "Kit", "Robin", "Sam", "Noor", "Bea", "Milo", "tv" }
            .Select((name, i) => new ListenerProfile { Id = i == 0 ? "fixture" : name.ToLowerInvariant().Replace(' ', '-'), Name = name }).ToList());
    Set("ProfileName", person == "june" ? "June" : "Alex");
    if (FixtureApi.Startup is "password-create" or "password-signin")
    {
        var create = FixtureApi.Startup == "password-create";
        Set("Profiles", new List<ListenerProfile> {
            new() { Id = "fixture", Name = "Yeeroo", RequiresPassword = true, NeedsPasswordSetup = create },
            new() { Id = "june", Name = "June" }, new() { Id = "kit", Name = "Kit" }, new() { Id = "zoe", Name = "Zoe" } });
        typeof(MusicSession).GetProperty("NeedsProfileSelection")!.SetValue(session, true);
    }
    Set("Server", "https://music.fixture.test/");
    Set("Offline", new OfflineLibrary(Path.Combine(repo, ".local", "popup-fixture-cache"), new Uri(session.Server), "fixture"));
    Set("PlaybackPreferences", new ListenerPreferences { SpotifySubscribed = FixtureApi.Startup == "spotify" ? null : false });
    string[] albums = ["Evening Signals", "Night Windows", "Long Way Home", "Early Hours", "All Along the Water", "Motion Study", "Winter Sessions", "Return to the Coast"];
    var library = albums.SelectMany((album, number) => Enumerable.Range(1, 3).Select(i => new MusicTrack {
        Title = i == 1 ? new[] { "First Light", "City Lights", "Afterglow", "Northbound", "Passing Clouds", "Soft Focus", "Midwinter", "Sand and Stone" }[number] : album + " – Part " + i,
        LibraryAlbum = album, Channel = new[] { "North Atlas", "Glass Harbor", "June Echo", "Silver Current" }[number % 4],
        Genre = new[] { "R&B / Soul", "Rhythm and Blues", "Drum and Bass", "DnB", "Rock", "Pop", "Jazz", "Ambient" }[number],
        Id = (number * 10 + i).ToString("D11"), Duration = 203, Saved = true
    })).ToList();
    if (FixtureApi.Startup.StartsWith("similar-"))
        library[0] = library[0] with { Channel = "Fixture Seed", Genre = "Fixture Genre" };
    // Same genre, another artist: a tapped song's queue must not pick it up.
    if (FixtureApi.Startup.StartsWith("similar-"))
        library[2] = library[2] with { Title = "Unrelated Song", Channel = "Other Artist", Genre = "Fixture Genre" };
    if (FixtureApi.Startup == "similar-preparing")
        library[1] = library[1] with { Title = "Local Match", Channel = "Fixture Seed", Genre = "Fixture Genre" };
    if (FixtureApi.Startup == "playlist-follow")
    {
        library[1] = library[1] with { Title = "Second Track" };
        library[2] = library[2] with { Title = "Third Track" };
    }
    if (FixtureApi.Startup == "music-shelves")
    {
        // Albums and sidebar shortcuts (12 Dec 2026): accented and Cyrillic names, a compilation, one album name shared by
        // two artists, and a placeholder album that must stay out of Albums.
        (string Title, string Album, string Artist)[] extra = [
            ("Ősz", "Ábránd", "Kati Hegedűs"), ("Tél", "Ábránd", "Kati Hegedűs"),
            ("Кукушка", "Звезда по имени Солнце", "Kino"), ("Пачка сигарет", "Звезда по имени Солнце", "Kino"),
            ("Hit One", "Greatest Hits", "North Atlas"), ("Hit Two", "Greatest Hits", "Glass Harbor"),
            ("Summer Mix 1", "Summer Party", "Artist A"), ("Summer Mix 2", "Summer Party", "Artist B"), ("Summer Mix 3", "Summer Party", "Artist C"),
            ("Loose Song", "Selected recordings", "Someone"), ("90s Song", "1999", "Glass Harbor"),
            ("Lonely Track", "Lonely Album", "Solo Act"), ("Single Song", "Some Single", "Single Act")];
        library.AddRange(extra.Select((song, i) => new MusicTrack { Id = $"shelf{i:D6}", Title = song.Title, LibraryAlbum = song.Album,
            Channel = song.Artist, Duration = 200, Saved = true }));
    }
    if (FixtureApi.Startup == "library-pages")
        library.AddRange(Enumerable.Range(1, 101).Select(i =>
            library[0] with { Id = $"extra{i:D6}", Title = $"Library page song {i}" }));
    if (FixtureApi.Startup == "better-quality")
    {
        library = library.Select(track => track with { Quality = BetterQualityFixture.Quality(track.Id) }).ToList();
        BetterQualityFixture.Watch(session);
    }
    Set("Library", library);
    var rememberPlayback = typeof(MusicSession).GetMethod("RememberPlaybackAttempt", BindingFlags.Instance | BindingFlags.NonPublic)!;
    rememberPlayback.Invoke(session, ["fedcba98765432100123456789abcdef", library[0], DateTimeOffset.UtcNow.AddMinutes(-2)]);
    const string interruptedAttempt = "edcba98765432100123456789abcdef0";
    rememberPlayback.Invoke(session, [interruptedAttempt, library[3], DateTimeOffset.UtcNow.AddMinutes(-1)]);
    typeof(MusicSession).GetMethod("RecordPlaybackObservation", BindingFlags.Instance | BindingFlags.NonPublic)!
        .Invoke(session, [interruptedAttempt, "early_end", 49.5, null]);
    var inMemoryAttempts = (System.Collections.IDictionary)typeof(MusicSession)
        .GetField("localPlaybackAttempts", BindingFlags.Instance | BindingFlags.NonPublic)!.GetValue(session)!;
    inMemoryAttempts.Remove((session.Server, session.User, interruptedAttempt));
    var kept = library[^4];
    var cached = library[^3];
    Set("Downloads", new List<MusicTrack> { kept });
    Set("DownloadedBytes", 2L * 1024 * 1024);
    typeof(MusicSession).GetField("cachedTracks", BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(session, new[] { cached });
    typeof(MusicSession).GetField("cachedHashes", BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(session,
        new Dictionary<string, HashSet<string>> { [cached.Id] = [cached.DownloadSha256] });
    typeof(MusicSession).GetField("cachedBytes", BindingFlags.Instance | BindingFlags.NonPublic)!.SetValue(session, 1024L * 1024);
    var handler = new FixtureApi(library);
    var api = new FamilyHubApi(new Uri(session.Server), handler);
    if (FixtureApi.Startup == "navigation")
    {
        var storage = Directory.CreateDirectory(Path.Combine(repo, ".local", "navigation-snapshots", Guid.NewGuid().ToString("N")));
        var cacheType = typeof(MusicSession).Assembly.GetType("FamilyHub.App.Services.ScreenDataCache", throwOnError: true)!;
        api.ScreenCache = (IScreenDataCache)Activator.CreateInstance(cacheType,
            BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic, null, [storage.FullName], null)!;
    }
    typeof(FamilyHubApi).GetField("csrf", BindingFlags.NonPublic | BindingFlags.Instance)!.SetValue(api, "fixture-csrf");
    if (FixtureApi.Startup is not ("update-offline" or "outage-files" or "outage-connect")) Set("Api", api);
    if (FixtureApi.Startup == "outage-session") session.SetMessage("Server unavailable", "warning");
    string[] mixes = ["Late Night Mix", "Quiet Mornings", "Weekend Drive", "After Hours", "On the Road", "House Mix", "November Picks", "First Listen"];
    Set("Playlists", mixes.Select((name, i) => i == 0 && FixtureApi.Startup == "playlist-follow" ? FixtureApi.FollowingPlaylist(library)
        : new MusicPlaylist { Id = "mix" + i, Name = name, OwnerId = "fixture", OwnerName = "Alex", CanEdit = true, CanDelete = true, CanManageAuthors = true, Shared = true, CoverUrl = "/test/mix" + (20 + i),
        Tracks = library.Skip(i * 2).Take(4).Select(t => new PlaylistTrack {
            Title = t.Title, Artist = t.Channel, SourceId = t.Id, State = "saved", Duration = t.Duration, Album = t.LibraryAlbum, AddedBy = "fixture", AddedAt = "2026-11-17T18:00:00Z"
        }).Concat(i == 7 ? [new PlaylistTrack { Title = "Station Lights", Artist = "North Atlas", State = "review" }] : [])
          // Songs the server does not have yet, as a playlist import leaves them (8 Dec 2026 visual check).
          .Concat(i == 0 && FixtureApi.Startup == "missing-songs"
              ? [new PlaylistTrack { Title = "Harbour Lights (Live at the Pier, 2019 Remaster)", Artist = "Glass Harbor", Album = "Pier Sessions", AddedBy = "fixture", AddedAt = "2026-11-17T18:00:00Z" },
                 new PlaylistTrack { Title = "Tide", Artist = "June Echo" }]
              : [])
          .Concat(i == 0 && FixtureApi.Startup == "paging"
              ? Enumerable.Range(1, 121).Select(n => new PlaylistTrack { Title = $"Paging song {n:D3}", Artist = "North Atlas" })
              : []).ToList()
    }).Concat([
        new MusicPlaylist { Id = "shared", Name = "Café Tapes", SourceUrl = "https://open.spotify.com/playlist/37i9dQZF1DX0Yxoavh5qJV", OwnerId = "june", OwnerName = "June", CanEdit = true, CoAuthors = ["fixture"] },
        new MusicPlaylist { Id = "radio", Name = "Night Station", OwnerId = "fixture", OwnerName = "Alex", Radio = true },
        new MusicPlaylist { Id = "old-radio", Name = "Early Station", OwnerId = "fixture", OwnerName = "Alex", SourceUrl = "familyhub-radio:track:42" }
    ]).Concat(FixtureApi.Startup != "playlist-access" ? [] : [
        new MusicPlaylist { Id = "AccessOwner00000000000", Name = "Shared by Alex", OwnerId = "fixture", OwnerName = "Alex", CanEdit = true, CanDelete = true, CanManageAuthors = true, Shared = true },
        new MusicPlaylist { Id = "AccessViewer0000000000", Name = "Shared by June", OwnerId = "june", OwnerName = "June", Shared = true }
    ]).ToList());
    handler.QualityPlaylists = session.Playlists;
    foreach (var track in library.Where((_, i) => i % 3 == 0).Reverse()) session.RecordListen(track);
    if (FixtureApi.Startup == "playlist-adds") Set("Playlists", PlaylistAddsFixture.Keep(session.Playlists));
    return session;
}

sealed class MemorySecureStorage : ISecureStorage
{
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> values = new();
    public Task<string?> GetAsync(string key) => Task.FromResult(values.GetValueOrDefault(key));
    public Task SetAsync(string key, string value) { values[key] = value; return Task.CompletedTask; }
    public bool Remove(string key) => values.TryRemove(key, out _);
    public void RemoveAll() => values.Clear();
}

sealed class WordFamiliesClock : TimeProvider
{
    private TimeSpan offset;
    public void Set(DateTimeOffset utc) => offset = utc - DateTimeOffset.UtcNow;
    public override DateTimeOffset GetUtcNow() => DateTimeOffset.UtcNow + offset;
}

sealed class MemoryPreferences : IPreferences
{
    readonly System.Collections.Concurrent.ConcurrentDictionary<string, object?> data = new();
    public bool ContainsKey(string key, string? sharedName = null) => data.ContainsKey(key);
    public void Remove(string key, string? sharedName = null) => data.TryRemove(key, out _);
    public void Clear(string? sharedName = null) => data.Clear();
    public void Set<T>(string key, T value, string? sharedName = null) => data[key] = value;
    public T Get<T>(string key, T defaultValue, string? sharedName = null) => data.TryGetValue(key, out var value) && value is T result ? result : defaultValue;
    public void RemovePrefix(string prefix) { foreach (var key in data.Keys.Where(key => key.StartsWith(prefix, StringComparison.Ordinal))) data.TryRemove(key, out _); }
}

static class PlatformStubs
{
    public static bool OnMainThread(ref bool __result) { __result = true; return false; }
    public static bool CachedFile(MusicTrack track, CancellationToken token, ref Task<string> __result)
    {
        __result = FixtureApi.Startup switch
        {
            "playback-recovery" => Task.FromResult($"https://music.fixture.test/fixture/audio/{track.Id}"),
            "similar-preparing" when track.Id == "00000000001" => DelayFileAsync(token),
            _ => Task.FromResult("fixture.mp3")
        };
        return false;
    }
    private static async Task<string> DelayFileAsync(CancellationToken token)
    {
        await Task.Delay(TimeSpan.FromSeconds(15), token);
        return "fixture.mp3";
    }
    internal static readonly string? Kind = Environment.GetEnvironmentVariable("DEVICE_KIND");
    public static bool DeviceName(ref string __result) { __result = Environment.GetEnvironmentVariable("DEVICE_NAME") ?? "This computer"; return false; }
    public static bool DeviceKind(ref string __result) { __result = Kind!; return false; }
    public static bool KeepsOwnVolume(ref bool __result) { __result = Kind is "android" or "iphone" or "ipad"; return false; }
    public static bool DefaultHttpHandler(ref HttpMessageHandler __result) { __result = new FixtureApi([]); return false; }
    public static bool ListAudioOutputs(ref Task<List<AudioOutput>> __result)
    {
        __result = Task.FromResult<List<AudioOutput>>([new("", "System default"), new("desk", "Desktop speakers")]);
        return false;
    }
    public static void LogOfflineError(Exception error) => Console.WriteLine("FIXTURE OFFLINE " + error);
}

sealed class FixtureDeck : IAudioDeck
{
    public event Action? Changed;
    public event Action? Ended;
    public event Action<string>? Failed;
    public static FixtureDeck? Last { get; private set; }
    public FixtureDeck() => Last = this;
    public void EndSong() => Ended?.Invoke();
    public bool Opening => false;
    public bool PlaybackRequested => Playing;
    public bool Playing { get; private set; }
    // With other devices on a real server the song runs, so that they can show where it is.
    private long since;
    private double at;
    public double Position
    {
        get => at + (Playing && FixtureApi.PlaybackServer is not null ? System.Diagnostics.Stopwatch.GetElapsedTime(since).TotalSeconds : 0);
        private set { at = value; since = System.Diagnostics.Stopwatch.GetTimestamp(); }
    }
    public double Duration { get; } = FixtureApi.Startup == "seek-localized" ? 317.5 : 203;
    public double Volume { get; set; }
    public bool TransportEnabled { private get; set; }
    public int Opens { get; private set; }
    public void PlayFile(string path, string title, string artist, bool play = true, bool background = false)
    {
        Opens++;
        SetPlaying(play);
    }
    public void SetPlaying(bool play) { Position = Position; Playing = play; Changed?.Invoke(); }
    public void RefreshPosition() { }
    public Task SeekAsync(double seconds) { Position = seconds; return Task.CompletedTask; }
    public void Stop() { Playing = false; Position = 0; }
    public void Interrupt(double position)
    {
        Position = position;
        Changed?.Invoke();
        Playing = false; Position = 0;
        Failed?.Invoke("Fixture stream ended early");
    }
}

sealed class FixtureClipboard : Microsoft.Maui.ApplicationModel.DataTransfer.IClipboard
{
    public static volatile string? Text;
    public static volatile string RandomQuery = "";
    public bool HasText => Text is not null;
    public event EventHandler<EventArgs>? ClipboardContentChanged { add { } remove { } }
    public Task SetTextAsync(string? text) { Text = text; return Task.CompletedTask; }
    public Task<string?> GetTextAsync() => Task.FromResult(Text);
}

sealed class FixtureLauncher : ILauncher
{
    public static volatile string? LastAddress;
    public Task<bool> CanOpenAsync(Uri uri) => Task.FromResult(true);
    public Task<bool> OpenAsync(Uri uri) { LastAddress = uri.AbsoluteUri; return Task.FromResult(true); }
    public Task<bool> OpenAsync(OpenFileRequest request) => Task.FromResult(false);
    public Task<bool> TryOpenAsync(Uri uri) => OpenAsync(uri);
}

sealed class FixtureApi(List<MusicTrack> library) : HttpMessageHandler
{
    public IReadOnlyList<MusicPlaylist> QualityPlaylists { get; set; } = [];
    internal static string FeedbackSubmission { get; private set; } = "{}";
    private JsonElement? report;
    private string feedbackStatus = "new";
    private readonly List<string> feedbackReplies = [];
    internal static DateTimeOffset WordleReset { get; set; } = DateTimeOffset.UtcNow.AddDays(1);
    internal static (int Count, bool Submitted) WordleMember { get; set; } = (-1, false);
    // The special word a preview run plays (SPECIAL_WORD), to check a real special day before it goes live.
    internal static string SpecialPreviewWord => Environment.GetEnvironmentVariable("SPECIAL_WORD") is { Length: 5 } chosen ? chosen.ToLowerInvariant() : "lunda";
    internal static string WordleActivity { get; private set; } = "{}";
    internal static int WordleRecapClaimed;
    internal static int WordleWatchCalls;
    internal static int WordleExplanationCalls;
    internal static int WordlePracticeSaved;
    private readonly List<(string Word, string[] Marks)> wordleGuesses = [];
    private string wordleDate = "";
    /// <summary>Who the next session belongs to, for two people on one board.</summary>
    public static volatile string NextUser = "fixture";
    private readonly string user = NextUser;
    public static volatile bool ListenRequest;
    public static volatile bool RemotePlaying;
    /// <summary>The server's own device list and presses (tests/support/playback_server.py): this host is one of several devices.</summary>
    internal static readonly string? PlaybackServer = Environment.GetEnvironmentVariable("PLAYBACK_SERVER");
    // Home activity: the online list the test sets, and how many times the app asked for it.
    public const string DefaultOnline = """
        {"members":[{"id":"fixture","name":"Alex","kind":"listening","title":"Station Lights","subtitle":"North Atlas","cover":"Station0001"},
        {"id":"june","name":"June","kind":"watching","title":"Harbor Lights","subtitle":"Season 1, episode 2","poster":"https://art.fixture.test/poster1.svg","progress":0.4},
        {"id":"sam","name":"Sam","kind":"wordle"},{"id":"robin","name":"Robin","kind":"online"}]}
        """;
    public static volatile string Online = DefaultOnline;
    public static int OnlineRequests;
    public static string TakeOnline() { Interlocked.Increment(ref OnlineRequests); return Online; }
    public static volatile string Startup = "none";
    // Profiles run in parallel against one host: each session has its own handler, so the album mark lives here.
    private bool albumComplete;
    public static volatile string HealthState = "ready";
    public static volatile string Outage = "";
    public static volatile MusicSession? LatestSession;
    public static volatile bool BlockPlaybackDiagnostics;
    public static readonly System.Collections.Concurrent.ConcurrentQueue<JsonElement> PlaybackDiagnostics = new();
    public static int UpdateChecks;
    public static int PublicUpdateRequests;
    public static readonly System.Collections.Concurrent.ConcurrentQueue<string> SimilarSeeds = new();
    public static volatile TaskCompletionSource SimilarRelease = new(TaskCreationOptions.RunContinuationsAsynchronously);
    public static volatile int PlaylistStep;
    public static volatile bool PlaylistPaused;
    public static int AlbumLookups;
    public static int NavigationDiscoveryRequests;
    private MusicTrack AlbumFinale => library[0] with { Id = "00100000042", Title = "Album Finale" };
    private MusicPlaylist HomeAlbum(bool prepared) => new()
    {
        Id = prepared ? "home-album-fixture" : "catalogue-album-fixture", Name = library[0].LibraryAlbum,
        OwnerId = prepared ? "fixture" : "", CanEdit = prepared,
        Tracks = library.Take(3).Append(AlbumFinale).Select((track, index) => new PlaylistTrack
        {
            Title = track.Title, Artist = track.Channel, Album = track.LibraryAlbum, Duration = track.Duration,
            SpotifyUri = "deezer:" + (index + 39), SourceId = index < 3 || PlaylistStep > 0 ? track.Id : null,
            State = index < 3 || PlaylistStep > 0 ? "saved" : "unmatched"
        }).ToList()
    };
    public static MusicPlaylist FollowingPlaylist(List<MusicTrack> tracks) => new()
    {
        Id = "mix0", Name = "Late Night Mix", OwnerId = "fixture", OwnerName = "Alex",
        CanEdit = true, CanDelete = true, CanManageAuthors = true, Shared = true,
        Tracks = tracks.Take(3).Select((t, index) => new PlaylistTrack
        {
            Title = t.Title, Artist = t.Channel, Duration = t.Duration, SpotifyUri = $"deezer:{index + 20}",
            State = index <= PlaylistStep ? "saved" : "queued", SourceId = index <= PlaylistStep ? t.Id : null
        }).ToList()
    };
    private bool reportReplacing;
    private bool qualityReplacing;
    private bool unofficialReplacing;
    private static readonly string ReleaseHash = new('a', 64);
    private const int ReleaseSize = 32 * 1024 * 1024;
    private static string? UpdateVersion(string scenario) => scenario switch
    {
        "update" or "update-offline" or "update-background" => "9.9.9",
        "update-current" => AppUpdater.CurrentVersion,
        "update-old" => "0.0.1",
        _ => null
    };
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
    {
        var path = request.RequestUri!.AbsolutePath;
        if (Startup == "navigation" && path == "/api/discovery")
        {
            Interlocked.Increment(ref NavigationDiscoveryRequests);
            await Task.Delay(350, token);
        }
        if (Startup == "better-quality" && BetterQualityFixture.Reply(request, library, QualityPlaylists) is { } betterQuality)
            return betterQuality;
        if (Startup == "playlist-adds" && await PlaylistAddsFixture.Reply(request, token) is { } playlistAdds)
            return playlistAdds;
        if ((Startup is "quick-play" or "better-quality") && await QuickPlayFixture.Reply(request, library, token) is { } quickPlay)
            return quickPlay;
        if (path.StartsWith("/api/food", StringComparison.Ordinal)) return await MusicPopupHost.FoodFixture.Reply(request, token);
        if (path.StartsWith("/api/groceries", StringComparison.Ordinal) || path.StartsWith("/api/recipes", StringComparison.Ordinal) || path.StartsWith("/api/plan", StringComparison.Ordinal))
            return await MusicPopupHost.GroceriesFixture.Reply(request, token);
        if (path == "/api/trakt/status") return new(HttpStatusCode.OK) { Content = new StringContent("{\"linked\":false}", Encoding.UTF8, "application/json") };
        if (path.StartsWith("/api/phone-notices", StringComparison.Ordinal))
            return new(HttpStatusCode.OK) { Content = new StringContent(request.Method == HttpMethod.Post ? """{"sent":true}""" : """{"available":true,"server":"https://home.example.test:8448","channel":"fh-0123456789abcdef01234567"}""", System.Text.Encoding.UTF8, "application/json") };
        if (path.StartsWith("/api/fitness", StringComparison.Ordinal))
            return await MusicPopupHost.FitnessStoreFixture.Reply(request, token);
        if (path.StartsWith("/api/sudoku/together", StringComparison.Ordinal))
            return await MusicPopupHost.SudokuTogetherFixture.Reply(request, user, token);
        if ((path.StartsWith("/api/watch/", StringComparison.Ordinal) || path == "/api/movies/ratings") && MusicPopupHost.SudokuTogetherFixture.WatchServer is { } watchServer)
            return await MusicPopupHost.SudokuTogetherFixture.Forward(watchServer, request, user, token);
        if (PlaybackServer is not null && (path.StartsWith("/api/playback/", StringComparison.Ordinal) || path.StartsWith("/api/access-keys", StringComparison.Ordinal)) && path != "/api/playback/diagnostics")
            return await MusicPopupHost.SudokuTogetherFixture.Forward(PlaybackServer, request, user, token);
        if (path.StartsWith("/api/game-inbox/", StringComparison.Ordinal))
            return await MusicPopupHost.GameInboxFixture.Reply(request, token);
        if (path == "/api/leaderboard")
            return await LeaderboardFixture.Reply(request.RequestUri, Startup, Outage == "on", token);
        if (path == "/api/profile/preferences" && request.Method == HttpMethod.Patch)
        {
            // The saved preferences come back as the server sends them: the request fields, accepted.
            var saved = System.Text.Json.Nodes.JsonNode.Parse(await request.Content!.ReadAsStringAsync(token))!.AsObject();
            saved["spotify_subscribed"] ??= false;
            return new(HttpStatusCode.OK) { Content = new StringContent("{\"preferences\":" + saved.ToJsonString() + "}", Encoding.UTF8, "application/json") };
        }
        if (Startup == "playback-recovery" && path == "/api/playback/diagnostics" && request.Method == HttpMethod.Post)
        {
            if (BlockPlaybackDiagnostics)
                return new(HttpStatusCode.TooManyRequests) { Content = new StringContent("""{"error":"Fixture diagnostics unavailable"}""", Encoding.UTF8, "application/json") };
            PlaybackDiagnostics.Enqueue(JsonSerializer.Deserialize<JsonElement>(await request.Content!.ReadAsStringAsync(token)));
            return new(HttpStatusCode.OK) { Content = new StringContent("""{"ok":true}""", Encoding.UTF8, "application/json") };
        }
        if (Startup == "outage-connect" && path == "/api/connect")
            throw new HttpRequestException("Fixture server unavailable");
        if (Outage == "on" && path == "/api/uploads")
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new {
                job = new { id = "outage-upload", key = "upload", title = "Fixture song", state = "queued", pending = true }
            }) };
        if (Outage == "on" && path.StartsWith("/api/", StringComparison.Ordinal))
            return new(HttpStatusCode.ServiceUnavailable) { Content = System.Net.Http.Json.JsonContent.Create(new { error = "HTTP 503 fixture" }) };
        if (Startup == "movies-collections" && await MovieCollectionsFixture.Respond(request, path, token) is { } collectionReply)
            return collectionReply;
        if (Startup == "movies-titles" && path.StartsWith("/api/movies/", StringComparison.Ordinal))
            return await MovieTitlesFixture.Respond(request, path, token);
        if ((Startup is "movies-polish" or "movies-collections") && path.StartsWith("/api/movies/", StringComparison.Ordinal))
        {
            string json;
            switch (path)
            {
                case "/api/movies/session":
                    json = """{"media_ticket":"fixture","url":"https://movies.fixture.test/","media_url":"https://music.fixture.test/","user":"viewer","downloads_enabled":true,"audio_tracks_enabled":true}""";
                    break;
                case "/api/movies/library":
                    using (var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token)))
                    {
                        var resource = payload.RootElement.GetProperty("path").GetString();
                        var query = payload.RootElement.GetProperty("query").GetString();
                        json = resource switch {
                            "Items" when query?.Contains("includeItemTypes=Series") == true =>
                                """{"result":{"Items":[{"Id":"series","Name":"Harbour Town","Type":"Series","ProviderIds":{"Tmdb":"42"}}],"TotalRecordCount":1}}""",
                            "Shows/series/Episodes" =>
                                """{"result":{"Items":[{"Id":"episode","Name":"Pilot","Type":"Episode","SeriesId":"series","ParentIndexNumber":1,"IndexNumber":1}],"TotalRecordCount":1}}""",
                            _ => """{"result":{"Items":[],"TotalRecordCount":0}}"""
                        };
                    }
                    break;
                case "/api/movies/matches":
                    // Get all seasons: a search for Lighthouse finds a series outside the library (11 Dec 2026).
                    using (var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token)))
                        if (payload.RootElement.GetProperty("query").GetString() == "Lighthouse")
                        {
                            json = """{"matches":[{"kind":"tv","id":77,"title":"Lighthouse Keepers","year":"2019"}]}""";
                            break;
                        }
                    json = """{"series_id":42,"seasons":[{"number":1,"episode_count":1},{"number":2,"episode_count":2},{"number":3,"episode_count":1}]}""";
                    break;
                case "/api/movies/downloads":
                    json = """{"available":true,"items":[{"name":"Harbour.Town.S02.1080p","state":"Downloading","progress":0.3,"eta":125}]}""";
                    break;
                case "/api/movies/missing-seasons":
                    // Get missing seasons: the library has season 1, so one pack holds seasons 2 and 3 (11 Dec 2026).
                    using (var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token)))
                    {
                        var owned = payload.RootElement.GetProperty("owned").EnumerateArray().Select(item => item.GetInt32()).ToArray();
                        await Task.Delay(400, token);
                        if (payload.RootElement.GetProperty("series").GetInt64() == 77 && owned.Length == 0)
                        {
                            json = """{"missing":[1,2,3,4],"not_found":[4],"plan":[{"title":"Lighthouse.Keepers.S01-S03.COMPLETE.2160p.WEB-DL-FIXTURE","seasons":[1,2,3],"size":31200000000,"seeders":9,"source":"Fixture","guid":"fixtureMissingSeasons002","indexerId":1,"height":2160}]}""";
                            break;
                        }
                        if (payload.RootElement.GetProperty("series").GetInt64() != 42 || !owned.SequenceEqual([1]))
                            return new(HttpStatusCode.BadRequest);
                        json = """{"missing":[2,3],"not_found":[],"plan":[{"title":"Harbour.Town.S02-S03.1080p.WEB-DL.DDP5.1.H.264-FIXTURE","seasons":[2,3],"size":8400000000,"seeders":21,"source":"Fixture","guid":"fixtureMissingSeasons001","indexerId":1,"height":1080}]}""";
                    }
                    break;
                case "/api/movies/download":
                    json = """{"state":"sent"}""";
                    break;
                case "/api/movies/season-episodes":
                    using (var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token)))
                    {
                        if (payload.RootElement.GetProperty("series").GetInt32() != 42 ||
                            payload.RootElement.GetProperty("season").GetInt32() != 1)
                            return new(HttpStatusCode.BadRequest);
                        var jpeg = Path.Combine(AppContext.BaseDirectory, "movie-polish-still.jpg");
                        var still = "data:image/jpeg;base64," + Convert.ToBase64String(await File.ReadAllBytesAsync(jpeg, token));
                        json = JsonSerializer.Serialize(new {episodes = new[] {new {number = 1, name = "Pilot", still}}});
                    }
                    break;
                default:
                    json = "{}";
                    break;
            }
            return new(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
        }
        if (Startup is "password-create" or "password-signin")
        {
            var creating = Startup == "password-create";
            if (path == "/api/connect")
                return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new {
                    family_profiles = true, csrf_token = "fixture-boot", profiles = new[] {
                        new { id = "fixture", name = "Yeeroo", requires_password = true, needs_password_setup = creating }
                    }
                }) };
            if (path is "/api/profile/select" or "/api/profile/password-setup")
            {
                using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
                var accepted = payload.RootElement.GetProperty("password").GetString() == "long enough pass"
                    && creating == (path == "/api/profile/password-setup");
                return accepted
                    ? new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new {
                        profile = new { id = "fixture", name = "Yeeroo" }, preferences = new { spotify_subscribed = false }, csrf_token = "fixture-signed-in"
                    }) }
                    : new(HttpStatusCode.Forbidden) { Content = System.Net.Http.Json.JsonContent.Create(new { error = "Incorrect password. Try again." }) };
            }
        }
        if (path == "/api/server/seeding")
        {
            if (HealthState == "seeding-error") return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new
            {
                goal = 2.0, last_sample_at = DateTimeOffset.UtcNow.AddSeconds(-20), stale = false,
                items = new object[]
                {
                    new { hash = new string('a', 40), name = "Peaky.Blinders.S01.1080p.BluRay.x264 [Season One]", state = "Seeding, no peers", ratio = 0.003, uploaded = 83436764L, downloaded = 25610367882L, reached_goal_at = (DateTimeOffset?)null },
                    new { hash = new string('b', 40), name = "Debian installer", state = "Seeding", ratio = 2.4, uploaded = 1902000000L, downloaded = 792723456L, reached_goal_at = (DateTimeOffset?)DateTimeOffset.UtcNow.AddDays(-2) },
                }
            }) };
        }
        if (path == "/api/server/stats/now" || path == "/api/server/stats" && request.RequestUri.Query.StartsWith("?range=", StringComparison.Ordinal))
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            object payload;
            if (path.EndsWith("/now", StringComparison.Ordinal))
            {
                if (HealthState == "current-error") return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
                payload = new ServerHealthNow
                {
                    At = now,
                    Mounts = [
                        new() { Mount = "/", Total = 120L << 30, Used = 38L << 30, Free = 76L << 30, Growth = 1L << 30,
                            Disks = [new("nvme0n1", "Passed")] },
                        new() { Mount = "/srv/familyhub", Total = 4L << 40, Used = 1680L << 30, Free = 2200L << 30, Growth = 37L << 30,
                            Disks = [new("sda", null)] }
                    ],
                    Networks = ["enp3s0", "VPN · tun0"],
                    Values = new()
                    {
                        ["cpu"] = 1.42, ["memory:used"] = 9.3 * (1L << 30), ["memory:available"] = 22.7 * (1L << 30),
                        ["power:cpu"] = 23.8, ["temperature:cpu"] = 73, ["temperature:nvme0n1"] = 41, ["temperature:sda"] = 55,
                        ["network:enp3s0:download"] = 2801254, ["network:enp3s0:upload"] = 183465,
                        ["network:VPN · tun0:download"] = 2570721, ["network:VPN · tun0:upload"] = 113062,
                    },
                    Monthly = new() { ["power:cpu"] = 16.28 },
                };
            }
            else
            {
                if (HealthState == "history-timeout") await Task.Delay(Timeout.InfiniteTimeSpan, token);
                if (HealthState == "empty-history") await Task.Delay(250, token);
                var range = request.RequestUri.Query[7..];
                var length = range switch { "24h" => 86400, "7d" => 604800, "90d" => 7776000, _ => 3600 };
                double[][] Points(double level, double change, int phase) =>
                    Enumerable.Range(1, 36).Select(i => new double[] {
                        now - length + i * (length / 36), Math.Round(level + change *
                            (Math.Sin(i * .45 + phase) + .35 * Math.Sin(i * 2.1 + phase)), 2)
                    }).ToArray();
                payload = new ServerHealthHistory
                {
                    At = now, Since = now - length, Step = length / 36,
                    Series = HealthState == "empty-history" ? [] : new()
                    {
                        ["network:enp3s0:download"] = Points(2150000, 1350000, 1),
                        ["network:enp3s0:upload"] = Points(644000, 430000, 6),
                        ["network:VPN · tun0:download"] = Points(1880000, 1210000, 1),
                        ["network:VPN · tun0:upload"] = Points(355000, 210000, 4),
                        ["cpu"] = Points(1.4, .9, 0), ["memory:used"] = Points(9.1 * (1L << 30), .8 * (1L << 30), 2),
                        ["memory:available"] = Points(22.9 * (1L << 30), .8 * (1L << 30), 5),
                        ["power:cpu"] = Points(23.9, 8.7, 3), ["temperature:cpu"] = Points(67, 12, 2),
                        ["temperature:sda"] = Points(49, 5, 3), ["temperature:nvme0n1"] = Points(39, 4, 4),
                        ["disk:/"] = Points(38L << 30, 1L << 29, 0), ["disk:/srv/familyhub"] = Points(1680L << 30, 8L << 30, 0),
                    },
                    Totals = new()
                    {
                        ["network:enp3s0:download"] = length * 2150000L, ["network:enp3s0:upload"] = length * 644000L,
                        ["network:VPN · tun0:download"] = length * 1880000L, ["network:VPN · tun0:upload"] = length * 355000L,
                    },
                };
            }
            return new HttpResponseMessage(HttpStatusCode.OK)
            { Content = new StringContent(JsonSerializer.Serialize(payload, FamilyHubApi.JsonOptions), Encoding.UTF8, "application/json") };
        }
        if (path.StartsWith("/api/playlists/Access", StringComparison.Ordinal) && request.Method == HttpMethod.Patch
            && QualityPlaylists.FirstOrDefault(p => path.EndsWith("/" + p.Id, StringComparison.Ordinal)) is { } sharing)
        {
            using var change = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            var fields = change.RootElement;
            var changed = sharing with
            {
                Shared = fields.TryGetProperty("shared", out var shared) ? shared.GetBoolean() : sharing.Shared,
                CoAuthors = fields.TryGetProperty("co_authors", out var authors) ? [.. authors.EnumerateArray().Select(a => a.GetString()!)] : sharing.CoAuthors
            };
            return new HttpResponseMessage(HttpStatusCode.OK)
            { Content = new StringContent(JsonSerializer.Serialize(new { playlist = changed }, FamilyHubApi.JsonOptions), Encoding.UTF8, "application/json") };
        }
        if (path == "/api/profile/name" && request.Method == HttpMethod.Patch)
        {
            using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            var name = payload.RootElement.GetProperty("name").GetString()!.Trim();
            var duplicate = name.Equals("June", StringComparison.OrdinalIgnoreCase);
            var renameBody = duplicate ? JsonSerializer.Serialize(new { error = "A profile with this name already exists." })
                : JsonSerializer.Serialize(new { profile = new ListenerProfile { Id = "fixture", Name = name } });
            return new HttpResponseMessage(duplicate ? HttpStatusCode.BadRequest : HttpStatusCode.OK)
            { Content = new StringContent(renameBody, Encoding.UTF8, "application/json") };
        }
        if (request.RequestUri!.Host == "api.github.com" && path.EndsWith("/releases/latest", StringComparison.Ordinal))
        {
            Interlocked.Increment(ref PublicUpdateRequests);
            var scenario = Startup;
            if (scenario == "update-failed") return new HttpResponseMessage(HttpStatusCode.ServiceUnavailable);
            if (UpdateVersion(scenario) is not { } version) return new HttpResponseMessage(HttpStatusCode.NotFound);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(JsonSerializer.Serialize(new {
                    tag_name = "v" + version,
                    assets = new[] { new { name = $"FamilyHub-Music-Windows-{version}.zip", state = "uploaded",
                        size = ReleaseSize, digest = "sha256:" + ReleaseHash } }
                }), Encoding.UTF8, "application/json")
            };
        }
        if (path == "/api/app-updates/windows-x64")
        {
            Interlocked.Increment(ref UpdateChecks);
            if (UpdateVersion(Startup) is not { } version) return new HttpResponseMessage(HttpStatusCode.NotFound);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(
                new AppRelease(version, ReleaseHash, ReleaseSize, "/api/app-updates/windows-x64/" + ReleaseHash)),
                Encoding.UTF8, "application/json") };
        }
        if (path == "/api/home/radio")
        {
            HomeRadioShortcut[] shortcuts = [
                new() { Key = "daily", Label = "Daily mix", TrackIds = [library[3].Id, library[0].Id] },
                new() { Key = "recent", Label = "Recently added mix", TrackIds = [library[4].Id] },
                ..(Startup == "home-151" ? new HomeRadioShortcut[] {
                    new() { Key = "morning", Label = "Morning mix", TrackIds = [library[0].Id] },
                    new() { Key = "genre:jazz", Label = "Jazz mix", TrackIds = [library[18].Id] },
                } : [])
            ];
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { shortcuts }) };
        }
        if (Startup == "music-shelves" && path == "/api/albums/catalogue")
            // The server's background matches: a one-song album nobody lists and a single are hidden; Greatest Hits has 12 songs.
            return new(HttpStatusCode.OK) { Content = new StringContent("""
                {"albums": {"lonelyalbum\nsoloact": ["", 0, ""], "somesingle\nsingleact": ["single", 1, ""],
                 "greatesthits\nnorthatlas": ["album", 12, ""]}, "complete": [], "checked": 3, "total": 3}
                """, System.Text.Encoding.UTF8, "application/json") };
        if (Startup == "artist-page" && path == "/api/albums/search")
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { albums = request.RequestUri!.Query.Contains("winter")
                ? new[] { new { id = "88", name = "Winter Album", artist = "June Echo", cover = "", total = 11 },
                          new { id = "89", name = "Snow Songs", artist = "North Atlas", cover = "", total = 9 } } : [] }) };
        if (Startup == "music-shelves" && path == "/api/albums/search")
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { albums = request.RequestUri!.Query.Contains("volt")
                ? new[] { new { id = "77", name = "High Voltage", artist = "AC/DC", cover = "", total = 2 } } : [] }) };
        if (Startup == "music-shelves" && path.StartsWith("/api/home/album", StringComparison.Ordinal)
            && (await request.Content!.ReadAsStringAsync(token)).Contains("\"deezer_id\":\"77\"", StringComparison.Ordinal))
        {
            // An album from the Albums search: none of it is in the library; Get album starts a whole-album download.
            var voltage = new MusicPlaylist
            {
                Id = "album-voltage", Name = "High Voltage", OwnerId = path == "/api/home/album" ? "" : "fixture", HomeAlbum = "album-voltage",
                AlbumView = path != "/api/home/album",
                Tracks = [new PlaylistTrack { Title = "T.N.T.", Artist = "AC/DC", Album = "High Voltage", Duration = 214, SpotifyUri = "deezer:701", State = "unmatched" },
                          new PlaylistTrack { Title = "Live Wire", Artist = "AC/DC", Album = "High Voltage", Duration = 349, SpotifyUri = "deezer:702", State = "unmatched" }]
            };
            object? state = path == "/api/home/album/get" ? new { state = "downloading", percent = 40 } : null;
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { playlist = voltage, request = state }) };
        }
        if (Startup == "music-shelves" && path.StartsWith("/api/home/album", StringComparison.Ordinal))
        {
            // Albums (12 Dec 2026): the full album for whichever library song was opened; Save returns a listed playlist.
            using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            var anchor = library.First(t => t.Id == payload.RootElement.GetProperty("recording_id").GetString());
            if (path == "/api/home/album/complete")
            {
                albumComplete = payload.RootElement.GetProperty("complete").GetBoolean();
                return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { ok = true }) };
            }
            if (anchor.LibraryAlbum == "1999" && !albumComplete)
                return new(HttpStatusCode.NotFound) { Content = System.Net.Http.Json.JsonContent.Create(new
                    { error = "No full tracklist was found for this album, so only your library songs are shown.", code = "album_not_found" }) };
            var songs = library.Where(t => t.LibraryAlbum == anchor.LibraryAlbum && t.Channel == anchor.Channel).ToList();
            var album = new MusicPlaylist
            {
                Id = "album-" + anchor.Id, Name = anchor.LibraryAlbum, OwnerId = path == "/api/home/album" ? "" : "fixture", CanEdit = path != "/api/home/album",
                HomeAlbum = "album-" + anchor.Id, AlbumView = path == "/api/home/album/play",
                Tracks = songs.Select((t, i) => new PlaylistTrack { Title = t.Title, Artist = t.Channel, Album = t.LibraryAlbum, Duration = t.Duration,
                    SpotifyUri = "deezer:" + (500 + i), SourceId = t.Id, State = "saved" })
                    .Concat(anchor.LibraryAlbum == "1999" ? [] : [new PlaylistTrack { Title = "Bonus Track", Artist = anchor.Channel, Album = anchor.LibraryAlbum, Duration = 180, SpotifyUri = "deezer:599", State = "unmatched" }]).ToList()
            };
            if (path == "/api/home/album/save") await Task.Delay(300, token);
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { playlist = album }) };
        }
        if (Startup == "home-151" && (path is "/api/home/album" or "/api/home/album/play"))
        {
            if (path == "/api/home/album" && Interlocked.Increment(ref AlbumLookups) == 1)
                return new(HttpStatusCode.ServiceUnavailable) { Content = System.Net.Http.Json.JsonContent.Create(new { error = "The album is temporarily unavailable." }) };
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { playlist = HomeAlbum(path.EndsWith("/play")) }) };
        }
        if (Startup == "home-151" && path == "/api/playlists/home-album-fixture/prepare")
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { state = PlaylistStep > 0 ? "done" : "running" }) };
        if (Startup == "home-151" && path == "/api/playlists")
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { playlists = new[] { HomeAlbum(true) } }) };
        if (path == "/api/recommendations" && Startup.StartsWith("similar-"))
        {
            using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            var offset = payload.RootElement.GetProperty("offset").GetInt32();
            await SimilarRelease.Task.WaitAsync(token);
            await Task.Delay(300, token);
            if (Startup is "similar-endless" or "similar-list")
            {
                // Every artist brings six songs by artists nobody has asked about yet: the first one 0 to 5, Band 0 the next six.
                // Closed pages of earlier checks keep their radios, so other artists get an empty answer. In similar-list a
                // library artist brings the first six too, after any list.
                var artist = payload.RootElement.GetProperty("seed_artist").GetString()!;
                var band = artist == "fixture seed" || Startup == "similar-list" && !artist.StartsWith("band ") ? -1
                    : artist.StartsWith("band ") ? int.Parse(artist[5..]) : -2;
                if (offset == 0 && band > -2) SimilarSeeds.Enqueue(artist);
                return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { state = "ready", from_deezer = true,
                    results = Enumerable.Range((band + 1) * 6, offset == 0 && band > -2 ? 6 : 0).Select(i => new { id = "deezer:" + (7000 + i), title = "Endless " + i, channel = "Band " + i, saved = false }) }) };
            }
            var failed = Startup == "similar-error";
            var response = failed ? """{"error":"Similar songs are unavailable right now."}"""
                : Startup == "similar-empty" ? """{"results":[],"state":"empty"}"""
                : offset > 0 ? """{"results":[],"state":"ready","from_deezer":true}"""
                : """
                  {"results":[
                    {"id":"fixture-001","title":"First Light (Official Audio)","channel":"Fixture Seed"},
                    {"id":"deezer:42","title":"Online Match","channel":"Related Artist","saved":false}],
                    "next_offset":8,"state":"ready","from_deezer":true}
                  """;
            return new HttpResponseMessage(failed ? HttpStatusCode.ServiceUnavailable : HttpStatusCode.OK)
            {
                Content = new StringContent(response, Encoding.UTF8, "application/json")
            };
        }
        if (Startup == "playlist-follow" && path == "/api/playlists/mix0/prepare")
        {
            if (request.Method == HttpMethod.Delete) PlaylistPaused = true;
            if (request.Method == HttpMethod.Post) PlaylistPaused = false;
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new
            {
                state = PlaylistPaused ? "paused" : PlaylistStep >= 2 ? "done" : "running",
                mode = "download", total = 3, processed = PlaylistStep + 1, saved = PlaylistStep + 1,
                active_downloads = new[] { new { index = PlaylistStep + 2, file_phase = "downloading" } }
            }) };
        }
        if (Startup == "music-shelves" && path == "/api/playlists")
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { playlists =
                Enumerable.Range(1, 14).Select(i => new MusicPlaylist { Id = $"shelf{i:D2}", Name = i == 3 ? "A playlist with a rather long name for the sidebar" : $"Playlist {i}",
                    OwnerId = i % 4 == 0 ? "june" : "fixture", OwnerName = i % 4 == 0 ? "June" : "Alex", Shared = i % 4 == 0, CanEdit = i % 4 != 0,
                    Tracks = library.Skip(i % 5).Take(2).Select(t => new PlaylistTrack { Title = t.Title, Artist = t.Channel, Duration = t.Duration,
                        SourceId = t.Id, State = "saved", SpotifyUri = "deezer:" + t.Id }).ToList() })
                .Append(HomeAlbum(true) with { Id = "album-view-hidden", Name = "Hidden album view", AlbumView = true }) }) };
        if (Startup == "playlist-follow" && path == "/api/playlists")
            return new(HttpStatusCode.OK) { Content = System.Net.Http.Json.JsonContent.Create(new { playlists = new[] { FollowingPlaylist(library) } }) };
        if (path == "/api/feedback" || path.StartsWith("/api/feedback/", StringComparison.Ordinal))
        {
            static HttpResponseMessage Feedback(object value, HttpStatusCode status = HttpStatusCode.OK) => new(status)
            {
                Content = new StringContent(JsonSerializer.Serialize(value), Encoding.UTF8, "application/json")
            };
            if (path == "/api/feedback" && request.Method == HttpMethod.Post)
            {
                if (Startup == "feedback-offline") return Feedback(new { error = "Feedback is offline. Try again." }, HttpStatusCode.ServiceUnavailable);
                FeedbackSubmission = await request.Content!.ReadAsStringAsync(token);
                using var payload = JsonDocument.Parse(FeedbackSubmission);
                report = payload.RootElement.Clone();
                return Feedback(new { id = report.Value.GetProperty("id").GetString() }, HttpStatusCode.Created);
            }
            var developer = Startup == "feedback-admin";
            if (report is not { } saved) return Feedback(new { can_manage = developer, reports = Array.Empty<object>() });
            var id = saved.GetProperty("id").GetString();
            var kind = saved.GetProperty("kind").GetString();
            var description = saved.GetProperty("description").GetString();
            if (path == "/api/feedback")
                return Feedback(new { can_manage = developer, reports = new[] { new { id, author = "Alex", kind, summary = description, status = feedbackStatus } } });
            if (path.Contains("/images/", StringComparison.Ordinal))
                return Feedback(new { mime = "image/png", data = saved.GetProperty("images")[0].GetProperty("data").GetString() });
            if (request.Method != HttpMethod.Get)
            {
                using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
                if (path.EndsWith("/replies", StringComparison.Ordinal))
                {
                    feedbackReplies.Add(payload.RootElement.GetProperty("message").GetString()!);
                    feedbackStatus = developer ? "waiting" : "new";
                }
                else feedbackStatus = payload.RootElement.GetProperty("status").GetString()!;
                return Feedback(new { ok = true });
            }
            return Feedback(new { id, kind, author = "Alex", description, status = feedbackStatus,
                replies = feedbackReplies.Select(message => new { author = "Developer", message }),
                events = developer ? saved.GetProperty("events") : (JsonElement?)null,
                images = saved.GetProperty("images").EnumerateArray().Select((image, index) => new { index, name = image.GetProperty("name").GetString() }) });
        }
        if (path == "/api/wordle/activity")
        {
            WordleActivity = await request.Content!.ReadAsStringAsync(token);
            return new(HttpStatusCode.OK) { Content = new StringContent("{}", Encoding.UTF8, "application/json") };
        }
        if (path == "/api/wordle/fixtures/lunda.png" && Environment.GetEnvironmentVariable("LUNDA_IMAGE") is { Length: > 0 } lundaImage && File.Exists(lundaImage))
        {
            var photo = new ByteArrayContent(await File.ReadAllBytesAsync(lundaImage));
            photo.Headers.ContentType = new(lundaImage.EndsWith(".png", StringComparison.OrdinalIgnoreCase) ? "image/png" : "image/jpeg");
            return new(HttpStatusCode.OK) { Content = photo };
        }
        if (path == "/api/wordle/fixtures/crate.png")
        {
            var art = new ByteArrayContent(Convert.FromBase64String(
                "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQBAMAAADt3eJSAAAAElBMVEUAAABNKhuLTyvWllj0vnq0ajS+VNvKAAAAAXRSTlMAQObYZgAAAJtJREFUeAEBkABv/wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABMzMxAAAAAAATRERDEAAAAAE0REREMQAAABMRERERExAAASQ0RERDQhAAASNVRERVMhAAASMlVEVSMhAAASNCVVUkMhAAASNEJVJEMhAAASNEVVVEMhAAASIiIiIiIhAAABEREREREQAAAAAAAAAAAAAEXlDYu6aQFvAAAAAElFTkSuQmCC"));
            art.Headers.ContentType = new("image/png");
            return new(HttpStatusCode.OK) { Content = art };
        }
        if (MusicPopupHost.SpecialDaysFixture.Owns(request.RequestUri!)) return await MusicPopupHost.SpecialDaysFixture.Reply(request, user, token);
        if (path is "/api/wordle/history" or "/api/wordle/family" or "/api/wordle/collection" && WordlePastFixture.Reply(path, request.RequestUri!, DateTimeOffset.UtcNow >= WordleReset ? "2026-11-22" : "2026-11-21") is { } past)
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(past), Encoding.UTF8, "application/json") };
        if (path is "/api/wordle/today" or "/api/wordle/guess" or "/api/wordle/stats" or "/api/wordle/family" or "/api/wordle/recap" or "/api/wordle/explanation" or "/api/wordle/explanation/word" or "/api/wordle/preview" or "/api/wordle/random" or "/api/wordle/practice-review" or "/api/wordle/practice-stats")
        {
            var nextDay = DateTimeOffset.UtcNow >= WordleReset;
            // Like the server, a word half guessed at midnight stays until it is finished.
            var carried = nextDay && wordleDate == "2026-11-21" && wordleGuesses.Count is > 0 and < 6 && wordleGuesses[^1].Word != "crate";
            if (path == "/api/wordle/today" && !request.RequestUri!.Query.Contains("unfinished=1")) carried = false;
            if (path == "/api/wordle/guess" && nextDay && wordleDate != "2026-11-22") carried = true;
            nextDay &= !carried;
            var day = nextDay ? "2026-11-22" : "2026-11-21";
            var yesterday = nextDay ? "2026-11-21" : "2026-11-20";
            var solution = Startup switch
            {
                "wordle-explanation-abstract" => "worth",
                "wordle-explanation-special" => "lunda",
                "wordle-lunda-preview" => SpecialPreviewWord,
                _ => WordleBadgesFixture.Answer(Startup) ?? "crate"
            };
            if (day != wordleDate) { wordleGuesses.Clear(); wordleDate = day; }
            if (Startup == "wordle-recap" && wordleGuesses.Count == 0)
                wordleGuesses.Add(("crate", ["correct", "correct", "correct", "correct", "correct"]));
            var member = WordleMember;
            var opponentFinished = member.Submitted || Startup is "wordle-recap" or "wordle-lucky";
            HttpResponseMessage Json(object value, HttpStatusCode status = HttpStatusCode.OK) => new(status)
            {
                Content = new StringContent(JsonSerializer.Serialize(value), Encoding.UTF8, "application/json")
            };
            if (path == "/api/wordle/explanation/word")
                return Json(new { date = "practice", word = "crate", special = false, phonetic = "/kreɪt/", picture = (object?)null, pending = false, hungarian = new[] { "láda", "rekesz" },
                    meanings = new[] { new { part_of_speech = "noun", definition_en = "A sturdy box for transporting goods.", definition_hu = "Erős láda áruk szállítására." } } });
            if (path == "/api/wordle/explanation")
            {
                var calls = Interlocked.Increment(ref WordleExplanationCalls);
                var date = Microsoft.AspNetCore.WebUtilities.QueryHelpers.ParseQuery(request.RequestUri!.Query)["date"].ToString();
                var isRecap = Startup == "wordle-recap" && date == yesterday;
                var lostToday = Startup == "wordle-unlucky" && wordleGuesses.Count == 6;
                // Only the explanation scenarios let today's explanation through, so other suites never meet its popup.
                var explanationScenario = Startup.StartsWith("wordle-explanation") || Startup is "wordle-lunda-preview" or "wordle-unlucky";
                if (!isRecap && (Startup == "wordle-explanation-forbidden" || !explanationScenario || date != day ||
                    (wordleGuesses.LastOrDefault().Word != solution && !lostToday)))
                    return Json(new { error = "The puzzle is still in progress." }, HttpStatusCode.Forbidden);

                var word = isRecap ? "grape" : solution;
                var pending = Startup == "wordle-explanation-pending" && calls == 1;
                var (phonetic, definitionEn, definitionHu) = word switch
                {
                    "grape" => ("/ɡreɪp/", "A small fruit that grows in bunches.", "Fürtökben termő, apró gyümölcs."),
                    "worth" => ("/wɜːθ/", "The value or importance of something.", "Valaminek az értéke vagy jelentősége."),
                    "lunda" => ((string?)null, "An owl in a family story.", (string?)null),
                    _ => ("/kreɪt/", "A sturdy box for transporting goods.", "Erős láda áruk szállítására.")
                };
                var meanings = new[] { new { part_of_speech = "noun", definition_en = definitionEn, definition_hu = definitionHu } };
                if (pending) meanings = [];
                else if (Startup == "wordle-lunda-preview")
                    meanings = [new { part_of_speech = "", definition_en = Environment.GetEnvironmentVariable("SPECIAL_MEANING") ?? "Má’s favourite animal, who we all wish a Happy BirdDay to!",
                        definition_hu = (string?)null }];
                else if (word == "crate")
                    meanings = [.. meanings, new { part_of_speech = "verb",
                        definition_en = "To pack goods into boxes so they can be stored, shipped or handled safely.", definition_hu = (string?)null }];
                string[] hungarian = word switch { "grape" => ["szőlő"], "worth" => ["érték"], "lunda" => [], _ => ["láda", "rekesz"] };
                return Json(new { date, word, phonetic, meanings, special = word == "lunda" || Startup == "wordle-lunda-preview", pending, hungarian,
                    picture = pending ? null : word == "crate" ? (object)new { url = "/api/wordle/fixtures/crate.png", credit = "Fixture illustration" }
                        : Startup == "wordle-lunda-preview" ? new { url = "/api/wordle/fixtures/lunda.png", credit = "Image: FamilyHub" } : null });
            }
            if (path == "/api/wordle/random") { FixtureClipboard.RandomQuery = request.RequestUri!.Query; return Json(new { word = "crate" }); }
            if (path == "/api/wordle/practice-review") Interlocked.Increment(ref FixtureApi.WordlePracticeSaved);
            if (path == "/api/wordle/practice-stats")
                return Json(Volatile.Read(ref FixtureApi.WordlePracticeSaved) == 0
                    ? new { played = 0, won = 0, current_streak = 0, best_streak = 0, distribution = new int[6], average_guesses = (double?)null, recent = Array.Empty<object>() }
                    : new { played = 14, won = 12, current_streak = 5, best_streak = 7, distribution = new[] { 1, 2, 4, 3, 2, 0 }, average_guesses = (double?)3.4,
                            recent = new object[] { new { word = "crate", status = "won", guesses = 1 }, new { word = "lunda", status = "lost", guesses = 6 }, new { word = "spore", status = "won", guesses = 4 } } });
            if (path == "/api/wordle/practice-review") return Json(new { review = new { remaining = new[] { 0 }, grades = new[] { new { kind = "brilliant", better = (string?)null } } } });
            if (path == "/api/wordle/preview")
            {
                using var preview = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
                var words = preview.RootElement.GetProperty("guesses").EnumerateArray().Select(item => item.GetString() ?? "").ToArray();
                if (words.Any(word => word.Length != 5 || word == "zzzzz")) return Json(new { error = "That word is outside the guess list." }, HttpStatusCode.BadRequest);
                const string previewAnswer = "crate";
                string[] ScoreWord(string word)
                {
                    var marks = new string[5];
                    var left = previewAnswer.ToCharArray();
                    for (var i = 0; i < 5; i++) if (word[i] == previewAnswer[i]) { marks[i] = "correct"; left[i] = ' '; }
                    for (var i = 0; i < 5; i++)
                    {
                        if (marks[i] is not null) continue;
                        var at = Array.IndexOf(left, word[i]);
                        if (at >= 0) { marks[i] = "present"; left[at] = ' '; } else marks[i] = "absent";
                    }
                    return marks;
                }
                var previewWon = words.Length > 0 && words[^1] == previewAnswer;
                var previewStatus = previewWon ? "won" : words.Length == 6 ? "lost" : "playing";
                return Json(new
                {
                    date = preview.RootElement.GetProperty("date").GetString(), status = previewStatus,
                    guesses = words.Select(word => new { word, marks = ScoreWord(word) }),
                    answer = previewStatus == "playing" ? null : previewAnswer,
                    review = previewStatus == "playing" ? null : new { remaining = words.Select((_, i) => i == words.Length - 1 && previewWon ? 0 : 2000 / (i + 1) / (i + 1)) }
                });
            }
            if (path == "/api/wordle/recap")
            {
                return Json(new { show = Startup == "wordle-recap" && Interlocked.Exchange(ref WordleRecapClaimed, 1) == 0 });
            }
            if (path == "/api/wordle/stats")
            {
                var finished = wordleGuesses.LastOrDefault().Word == solution ||
                    Startup == "wordle-unlucky" && wordleGuesses.Count == 6;
                var reveal = finished && opponentFinished;
                // Like the server, a finished player gets the other finished players' rows before everyone is done.
                var showJune = reveal || finished && Startup == "wordle-partial";
                var alex = new { profile_id = "fixture", name = "Alex", played = 1, won = 1, favorite_guesses = Array.Empty<object>() };
                var june = new { profile_id = "june", name = "June", played = 3, won = 2,
                    favorite_guesses = new object[] { new { word = "grape", count = 3 } } };
                return Json(new
                {
                    personal = new { played = 1, won = 1, current_streak = 1, best_streak = 1, distribution = new[] { 0, 0, 1, 0, 0, 0 } },
                    family = showJune ? new[] { alex, june } : new[] { alex },
                    family_totals = reveal ? new { played = 4, won = 3, distribution = new[] { 0, 1, 2, 0, 0, 0 },
                        today = new { completed = 2, won = 2, members = 2 } } : null,
                    history = new[] { new { date = day, status = "won", guesses = 3 } },
                    insights = new
                    {
                        members = new Dictionary<string, object>
                        {
                            ["fixture"] = new { win_percent = 100, average_guesses = 3.0, hard_played = 1, hard_won = 1, hard_clear_percent = 100,
                                average_ms_per_guess = 9000, average_ms_per_game = 27000, longest_game = new { ms = 27000, date = day },
                                shortest_game = new { ms = 27000, date = day }, slowest_word = new { word = "crate", ms = 18600, date = day },
                                rounds_won = 1, rounds_played = 2 },
                            ["june"] = new { win_percent = 67, average_guesses = 2.5, hard_played = 2, hard_won = 1, hard_clear_percent = 50,
                                average_ms_per_guess = 7000, average_ms_per_game = 21000, longest_game = new { ms = 40000, date = day },
                                shortest_game = new { ms = 11000, date = day }, slowest_word = new { word = "grape", ms = 18600, date = day },
                                rounds_won = 1, rounds_played = 2 },
                        }.Where(entry => showJune || entry.Key == "fixture").ToDictionary(entry => entry.Key, entry => entry.Value),
                        family = reveal ? new { current_streak = 4, best_streak = 6, rounds = 2 } : null,
                        recap = reveal && Startup == "wordle-recap" ? new
                        {
                            date = yesterday, answer = "grape", missed = new[] { "Sam" },
                            results = new object[]
                            {
                                new { profile_id = "june", name = "June", status = "won", guesses = 3, active_ms = 41000, hard = true, rank = 1, winner = true },
                                new { profile_id = "fixture", name = "Alex", status = "won", guesses = 3, active_ms = 52000, hard = false, rank = 2, winner = false },
                            }
                        } : null,
                    }
                });
            }
            if (path == "/api/wordle/guess")
            {
                if (Startup == "wordle-delayed") await Task.Delay(4000, token);
                using var data = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
                var payload = data.RootElement;
                var word = payload.GetProperty("word").GetString()!;
                if (payload.GetProperty("date").GetString() != day || payload.GetProperty("guess_count").GetInt32() != wordleGuesses.Count)
                    return Json(new { error = "The puzzle changed." }, HttpStatusCode.Conflict);
                if (word == "zzzzz") return Json(new { error = "Not in the word list." }, HttpStatusCode.BadRequest);
                if (word == "plate")
                {
                    wordleGuesses.Add(("brave", ["absent", "correct", "correct", "absent", "correct"]));
                    return Json(new { error = "The puzzle changed." }, HttpStatusCode.Conflict);
                }
                wordleGuesses.Add((word, word == solution ? ["correct", "correct", "correct", "correct", "correct"]
                    : WordleBadgesFixture.Answer(Startup) is null ? ["absent", "absent", "correct", "correct", "correct"] : WordleBadgesFixture.Marks(word, solution)));
            }
            var won = wordleGuesses.LastOrDefault().Word == solution;
            var lost = (Startup == "wordle-unlucky" || WordleBadgesFixture.Answer(Startup) is not null) && wordleGuesses.Count == 6 && !won;
            var finishedBoard = won || lost;
            var fastFamilyWin = Startup == "wordle-lucky";
            var familyRevealed = finishedBoard && opponentFinished;
            string[] juneMarks = ["absent", "correct", "present", "absent", "absent"];
            string[] winningMarks = ["correct", "correct", "correct", "correct", "correct"];
            // "wordle-partial": June has finished but a third profile has not, so the family is not fully revealed.
            var partial = Startup == "wordle-partial";
            var juneDone = member.Submitted || partial;
            var juneGuesses = new[] { new { word = "grape", marks = juneMarks } };
            if (fastFamilyWin || Startup == "wordle-recap") juneGuesses = [new { word = "crate", marks = winningMarks }];
            else if (juneDone) juneGuesses = [.. juneGuesses, new { word = "crate", marks = winningMarks }];
            var family = new[] { new { id = "fixture", name = "Alex", rows = Array.Empty<string[]>(), guesses = (object?)null, active_ms = finishedBoard ? 23000 : (int?)null, review = (object?)null, finished = finishedBoard },
                new { id = "june", name = "June", rows = juneGuesses.Select(guess => guess.marks).ToArray(),
                    guesses = finishedBoard ? juneGuesses : (object?)null,
                    active_ms = fastFamilyWin || juneDone ? 11000 : (int?)null,
                    review = finishedBoard && (fastFamilyWin || juneDone)
                        ? new { remaining = fastFamilyWin ? new[] { 0 } : new[] { 12, 0 } } : (object?)null, finished = juneDone } };
            if (Startup == "wordle-results")
            {
                // More players for the full-screen results: one slower solver with Hard Mode rules and one who ran out of guesses.
                string[] gone = ["absent", "absent", "absent", "absent", "absent"];
                string[] near = ["absent", "present", "correct", "absent", "correct"];
                var kitGuesses = new[] { new { word = "slate", marks = near }, new { word = "brave", marks = near }, new { word = "grate", marks = new[] { "absent", "correct", "correct", "correct", "correct" } },
                    new { word = "crate", marks = winningMarks } };
                var zoeGuesses = new[] { new { word = "audio", marks = gone }, new { word = "whisk", marks = gone }, new { word = "frost", marks = near },
                    new { word = "plumb", marks = gone }, new { word = "dandy", marks = gone }, new { word = "chunk", marks = gone } };
                family = [.. family,
                    new { id = "kit", name = "Kit", rows = kitGuesses.Select(guess => guess.marks).ToArray(), guesses = finishedBoard ? kitGuesses : (object?)null,
                        active_ms = (int?)74000, review = finishedBoard ? new { remaining = new[] { 1200, 150, 12, 0 }, hard_rules = true } : (object?)null, finished = true },
                    new { id = "zoe", name = "Zoe", rows = zoeGuesses.Select(guess => guess.marks).ToArray(), guesses = finishedBoard ? zoeGuesses : (object?)null,
                        active_ms = (int?)142000, review = finishedBoard ? new { remaining = new[] { 900, 400, 60, 20, 8, 3 }, outcome = "unlucky", final_options = 3 } : (object?)null, finished = true }];
            }
            if (Startup == "wordle-watch" && finishedBoard && path == "/api/wordle/family")
            {
                // Watching (12 Dec 2026): June is still playing, and each refresh shows one more of her guesses.
                var step = Math.Min(++WordleWatchCalls, 3);
                var watched = new[] { new { word = "grape", marks = juneMarks }, new { word = "slate", marks = new[] { "absent", "absent", "correct", "correct", "correct" } },
                    new { word = "brace", marks = new[] { "absent", "correct", "correct", "absent", "correct" } } }.Take(step).ToArray();
                return Json(new { date = day, family_revealed = false, family = new object[] { family[0],
                    new { id = "june", name = "June", rows = watched.Select(guess => guess.marks).ToArray(), guesses = watched, finished = false,
                        playing_now = true, draft_count = 2, draft = new[] { "SL", "BR", "CR" }[step - 1] } } });
            }
            if (!familyRevealed && !(partial && finishedBoard)) family = family[..1];
            if (path == "/api/wordle/family") return Json(new { date = day, family, family_revealed = familyRevealed });
            return Json(new
            {
                date = day,
                status = won ? "won" : lost ? "lost" : "playing",
                special = Startup is "wordle-explanation-special" or "wordle-lunda-preview",
                guesses = wordleGuesses.Select(guess => new { word = guess.Word, marks = guess.Marks }),
                answer = finishedBoard ? solution : null,
                active_ms = finishedBoard ? 23000 : (int?)null,
                review = finishedBoard && WordleBadgesFixture.Answer(Startup) is not null ? WordleBadgesFixture.Review([.. wordleGuesses.Select(guess => guess.Word)], solution)
                    : finishedBoard ? new { remaining = wordleGuesses.Select((_, i) => won && i == wordleGuesses.Count - 1 ? 0 : 6 - i),
                    outcome = lost ? "unlucky" : fastFamilyWin ? "lucky" : null,
                    final_options = lost ? 2 : fastFamilyWin ? 5193 : (int?)null,
                    hard_rules = won && wordleGuesses.Count == 2 && wordleGuesses[0].Word == "slate",
                    grades = wordleGuesses.Select((_, i) => new { kind = won && i == wordleGuesses.Count - 1 ? i == 0 ? "legendary" : "best" : i == 0 ? "book" : "inaccuracy",
                        better = i == 0 || (won && i == wordleGuesses.Count - 1) ? null : "crane" }),
                    guess_times_ms = wordleGuesses.Select((_, i) => i == 0 ? 4400 : 18600) } : (object?)null,
                family,
                family_revealed = familyRevealed,
                local_solution = Startup is "wordle-delayed" or "wordle-lucky" or "wordle-unlucky" ? "crate" : null,
                opener = WordleBadgesFixture.Answer(Startup) is null ? "slate" : WordleBadgesFixture.Opener,
                past = carried,
                next_reset = nextDay || carried ? WordleReset.AddDays(1) : WordleReset
            });
        }
        if (path == "/api/listening/events") {
            using var events = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(JsonSerializer.Serialize(new {
                acknowledged = events.RootElement.GetProperty("events").EnumerateArray().Select(e => e.GetProperty("event_id").GetString()).ToList()
            }), Encoding.UTF8, "application/json") };
        }
        if (request.Method == HttpMethod.Post &&
            (path is "/api/catalogue/reports/replace" or "/api/catalogue/source-quality/00000000002/replace"
                or "/api/catalogue/source-quality/00000000003/replace"))
        {
            using var payload = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(token));
            var fields = payload.RootElement;
            var isReport = path == "/api/catalogue/reports/replace";
            var isSuggested = path == "/api/catalogue/source-quality/00000000002/replace";
            var approved = isSuggested
                ? fields.GetProperty("candidate_id").GetString() == "Station0001"
                : (!isReport || fields.GetProperty("key").GetString() == "fixture:00000000001") &&
                    fields.GetProperty("url").GetString() == "https://youtu.be/Station0001";
            if (!approved)
                return new HttpResponseMessage(HttpStatusCode.BadRequest)
                {
                    Content = new StringContent("""{"error":"Choose a valid YouTube recording link."}""", Encoding.UTF8, "application/json")
                };
            if (isReport) reportReplacing = true;
            else if (isSuggested) qualityReplacing = true;
            else unofficialReplacing = true;
            return new HttpResponseMessage(HttpStatusCode.Accepted)
            {
                Content = new StringContent("""{"state":"replacing"}""", Encoding.UTF8, "application/json")
            };
        }
        var body = path switch
        {
            "/api/files/list" => """{"entries":[]}""",
            "/api/library" => JsonSerializer.Serialize(new { results = Startup == "home-151" && PlaylistStep > 0 ? library.Append(AlbumFinale) : library }),
            "/api/playback/diagnostics" => """
                {"actions":[
                    {"action":"fedcba98765432100123456789abcdef","events":[
                        {"stage":"client_play","client_ms":0},
                        {"stage":"stream_response_ready","server_ms":180},
                        {"stage":"client_position_advanced","client_ms":740},
                        {"stage":"client_stream_failed","client_ms":6000},
                        {"stage":"client_failed","client_ms":7000}]},
                    {"action":"adb80533000000000000000000000000","events":[
                        {"stage":"client_fallback","client_ms":35187},
                        {"stage":"client_fallback_ready","client_ms":77640}]},
                    {"action":"cdb80533000000000000000000000000","events":[
                        {"stage":"client_position_advanced","client_ms":745}]},
                    {"action":"ddcba98765432100123456789abcdef0","events":[
                        {"stage":"client_position_advanced","client_ms":745},
                        {"stage":"client_native_error","client_ms":52300,"position_ms":50411,"reason":"ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT"}]}
                ]}
                """,
            "/api/search" when Startup.StartsWith("similar-") => """{"results":[{"id":"00000000001","title":"First Light","channel":"Fixture Seed","genre":"Fixture Genre","duration":203,"saved":true}],"complete":true}""",
            "/api/quickplay" => """{"results":[{"id":"00000000001","title":"First Light","channel":"North Atlas","saved":true},{"id":"00000000011","title":"City Lights","channel":"Glass Harbor","saved":true},{"id":"deezer:42","title":"Online Match","channel":"Related Artist","saved":false},{"id":"00000000021","title":"Afterglow","channel":"June Echo","saved":true},{"id":"00000000031","title":"Northbound","channel":"Silver Current","saved":true},{"id":"00000000041","title":"Passing Clouds","channel":"North Atlas","saved":true}],"total":24}""",
            "/api/online-playlists" when Startup == "artist-page" && request.RequestUri!.Query.Contains("spotify") => """{"results":[{"provider":"spotify","url":"https://open.spotify.com/playlist/37i9dQZF1DX0Yxoavh5q00","name":"Winter Songs 1","owner":"June Echo","count":0,"cover_url":"/api/online-playlists/covers/a.jpg"},{"provider":"spotify","url":"https://open.spotify.com/playlist/37i9dQZF1DX0Yxoavh5q01","name":"Christmas Classics for the whole family 2","owner":"June Echo","count":0,"cover_url":"/api/online-playlists/covers/a.jpg"},{"provider":"spotify","url":"https://open.spotify.com/playlist/37i9dQZF1DX0Yxoavh5q02","name":"Snowed In 3","owner":"June Echo","count":0,"cover_url":"/api/online-playlists/covers/a.jpg"},{"provider":"spotify","url":"https://open.spotify.com/playlist/37i9dQZF1DX0Yxoavh5q03","name":"Winter Songs 4","owner":"June Echo","count":0,"cover_url":"/api/online-playlists/covers/a.jpg"}]}""",
            "/api/online-playlists" when Startup == "artist-page" && request.RequestUri!.Query.Contains("deezer") => """{"results":[{"provider":"deezer","url":"https://www.deezer.com/playlist/100","name":"Winter Songs 1","owner":"June Echo","count":45,"cover_url":"/api/online-playlists/covers/a.jpg"},{"provider":"deezer","url":"https://www.deezer.com/playlist/101","name":"Christmas Classics for the whole family 2","owner":"June Echo","count":45,"cover_url":"/api/online-playlists/covers/a.jpg"},{"provider":"deezer","url":"https://www.deezer.com/playlist/102","name":"Snowed In 3","owner":"June Echo","count":45,"cover_url":"/api/online-playlists/covers/a.jpg"},{"provider":"deezer","url":"https://www.deezer.com/playlist/103","name":"Winter Songs 4","owner":"June Echo","count":45,"cover_url":"/api/online-playlists/covers/a.jpg"}]}""",
            "/api/online-playlists" when Startup == "artist-page" => """{"results":[{"provider":"youtube","url":"https://www.youtube.com/playlist?list=PLaFD9O_6n00","name":"Winter Songs 1","owner":"June Echo","count":0,"cover_url":"/api/online-playlists/covers/a.jpg"},{"provider":"youtube","url":"https://www.youtube.com/playlist?list=PLaFD9O_6n01","name":"Christmas Classics for the whole family 2","owner":"June Echo","count":0,"cover_url":"/api/online-playlists/covers/a.jpg"},{"provider":"youtube","url":"https://www.youtube.com/playlist?list=PLaFD9O_6n02","name":"Snowed In 3","owner":"June Echo","count":0,"cover_url":"/api/online-playlists/covers/a.jpg"},{"provider":"youtube","url":"https://www.youtube.com/playlist?list=PLaFD9O_6n03","name":"Winter Songs 4","owner":"June Echo","count":0,"cover_url":"/api/online-playlists/covers/a.jpg"}]}""",
            "/api/online-playlists" => """{"results":[]}""",
            "/api/online-playlists/open" => """{"name":"Winter Songs 1","count":30,"results":[{"id":"00000000001","title":"First Light","channel":"North Atlas","duration":203,"saved":true},{"id":"spotify:0000000000000000000001","title":"Online Song 1","channel":"Band 1","duration":200,"saved":false},{"id":"spotify:0000000000000000000002","title":"Online Song 2","channel":"Band 2","duration":200,"saved":false},{"id":"spotify:0000000000000000000003","title":"Online Song 3","channel":"Band 3","duration":200,"saved":false},{"id":"spotify:0000000000000000000004","title":"Online Song 4","channel":"Band 4","duration":200,"saved":false},{"id":"spotify:0000000000000000000005","title":"Online Song 5","channel":"Band 5","duration":200,"saved":false},{"id":"spotify:0000000000000000000006","title":"Online Song 6","channel":"Band 6","duration":200,"saved":false},{"id":"spotify:0000000000000000000007","title":"Online Song 7","channel":"Band 7","duration":200,"saved":false},{"id":"spotify:0000000000000000000008","title":"Online Song 8","channel":"Band 8","duration":200,"saved":false},{"id":"spotify:0000000000000000000009","title":"Online Song 9","channel":"Band 9","duration":200,"saved":false},{"id":"spotify:0000000000000000000010","title":"Online Song 10","channel":"Band 10","duration":200,"saved":false},{"id":"spotify:0000000000000000000011","title":"Online Song 11","channel":"Band 11","duration":200,"saved":false},{"id":"spotify:0000000000000000000012","title":"Online Song 12","channel":"Band 12","duration":200,"saved":false},{"id":"spotify:0000000000000000000013","title":"Online Song 13","channel":"Band 13","duration":200,"saved":false},{"id":"spotify:0000000000000000000014","title":"Online Song 14","channel":"Band 14","duration":200,"saved":false},{"id":"spotify:0000000000000000000015","title":"Online Song 15","channel":"Band 15","duration":200,"saved":false},{"id":"spotify:0000000000000000000016","title":"Online Song 16","channel":"Band 16","duration":200,"saved":false},{"id":"spotify:0000000000000000000017","title":"Online Song 17","channel":"Band 17","duration":200,"saved":false},{"id":"spotify:0000000000000000000018","title":"Online Song 18","channel":"Band 18","duration":200,"saved":false},{"id":"spotify:0000000000000000000019","title":"Online Song 19","channel":"Band 19","duration":200,"saved":false},{"id":"spotify:0000000000000000000020","title":"Online Song 20","channel":"Band 20","duration":200,"saved":false},{"id":"spotify:0000000000000000000021","title":"Online Song 21","channel":"Band 21","duration":200,"saved":false},{"id":"spotify:0000000000000000000022","title":"Online Song 22","channel":"Band 22","duration":200,"saved":false},{"id":"spotify:0000000000000000000023","title":"Online Song 23","channel":"Band 23","duration":200,"saved":false},{"id":"spotify:0000000000000000000024","title":"Online Song 24","channel":"Band 24","duration":200,"saved":false},{"id":"spotify:0000000000000000000025","title":"Online Song 25","channel":"Band 25","duration":200,"saved":false},{"id":"spotify:0000000000000000000026","title":"Online Song 26","channel":"Band 26","duration":200,"saved":false},{"id":"spotify:0000000000000000000027","title":"Online Song 27","channel":"Band 27","duration":200,"saved":false},{"id":"spotify:0000000000000000000028","title":"Online Song 28","channel":"Band 28","duration":200,"saved":false},{"id":"spotify:0000000000000000000029","title":"Online Song 29","channel":"Band 29","duration":200,"saved":false}]}""",
            "/api/artist-songs" when Startup == "artist-page" => """{"photo":"/api/artists/photos/0123456789abcdef0123456789abcdef.jpg","results":[{"id":"00000000001","title":"First Light","channel":"North Atlas","duration":203,"saved":true},{"id":"deezer:701","title":"Cold Tide (Official Video)","channel":"North Atlas","duration":245,"saved":false},{"id":"00000000041","title":"Passing Clouds","channel":"North Atlas","duration":203,"saved":true},{"id":"deezer:711","title":"Online Release 1","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:712","title":"Online Release 2","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:713","title":"Online Release 3","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:714","title":"Online Release 4","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:715","title":"Online Release 5","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:716","title":"Online Release 6","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:717","title":"Online Release 7","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:718","title":"Online Release 8","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:719","title":"Online Release 9","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:720","title":"Online Release 10","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:721","title":"Online Release 11","channel":"North Atlas","duration":200,"saved":false},{"id":"deezer:722","title":"Online Release 12","channel":"North Atlas","duration":200,"saved":false}]}""",
            "/api/artist-songs" => """{"results":[{"id":"deezer:777","title":"Online Release","channel":"North Atlas","duration":200,"saved":false}]}""",
            "/api/search" => "{\"tracks\":[],\"results\":[],\"complete\":true}",
            "/api/listening/rooms" => """{"rooms":[]}""",
            "/api/listening/pokes" when ListenRequest => """{"requests":[{"id":"invite-1","sender":"june","name":"June","kind":"invite","room_id":"fixture-room"}]}""",
            "/api/listening/pokes" => """{"requests":[]}""",
            "/api/discovery/follow" => """{"artists":[]}""",
            "/api/playback/devices" when RemotePlaying => """{"devices":[{"id":"phone","name":"June's phone","kind":"android","playing":true,"status":"playing","duration":241,"position":62,"queue_rev":3,"age":1,"active":true,"accepts":["shuffle","repeat","stop"],"shuffle":false,"repeat_mode":"off","track":{"id":"00000000001","title":"First Light","channel":"North Atlas"}}]}""",
            "/api/playback/devices" => """{"devices":[{"id":"other","name":"Living room PC","kind":"windows"},{"id":"phone","name":"June’s phone","kind":"android"}]}""",
            "/api/catalogue/reports" when request.Method == HttpMethod.Get =>
                $$"""{"reports":[{"key":"fixture:00000000001","id":"00000000001","title":"First Light","artist":"North Atlas","profile":"june","reason":"wrong_recording","replacing":{{(reportReplacing ? "true" : "false")}}}]}""",
            "/api/catalogue/source-quality" =>
                $$"""
                {"songs":[
                    {"id":"00000000002","title":"Evening Signals","artist":"North Atlas","verdict":"suspect",
                     "replacing":{{(qualityReplacing ? "true" : "false")}},"queued":{{(qualityReplacing ? "true" : "false")}},
                     "proposed_replacement":{"id":"Station0001","channel":"North Atlas"}
                    },
                    {"id":"00000000003","title":"Northbound","artist":"North Atlas","verdict":"unofficial",
                     "replacing":{{(unofficialReplacing ? "true" : "false")}},"replacement_checked":true}
                ]}
                """,
            "/api/catalogue/review" when request.RequestUri.Query.Contains("work=queue") => """
                {"can_edit":true,"playlist_gaps_total":1,"playlist_gaps":[{"playlist_id":"mix7","owner_id":"fixture","playlist_name":"First Listen","title":"Queued recording","retry_reason":"No verified recording match","retry_at":1800000000,"state":"error"}]}
                """,
            "/api/catalogue/review" => """
                {"can_edit":true,"metadata_total":1,
                 "metadata":[{"id":"00000000001","title":"First Light","missing":["album"],"current":{"artist":"North Atlas","title":"First Light"},"suggested":{"album":"Evening Signals"}}],
                 "trimming_total":1,"trimming":[{"id":"00000000002","title":"Evening Signals – Part 2","artist":"North Atlas","positions":[8.5],"requested_by":["June"]}],
                 "playlist_gaps_total":1,"playlist_gaps":[{"playlist_id":"mix7","owner_id":"fixture","playlist_name":"First Listen","index":4,"title":"Station Lights","artist":"North Atlas","state":"review","can_edit":true}]}
                """,
            "/api/playlists/mix7/match" => """{"revision":0,"track":{"candidates":[{"id":"Station0001","title":"Station Lights","channel":"North Atlas","duration":192},{"id":"Station0002","title":"Station Lights (Live at the Harbour, 2019 Remaster)","channel":"North Atlas Official","duration":248,"saved":true,"quality":{"codec":"mp3","bitrate_kbps":128,"lossless":false}}]}}""",
            "/api/playlists/mix7/recording" => """{"playlist":{}}""",
            "/api/playlists/mix7/torrents" => """{"album":"Harbour Nights","releases":[{"slot":"lossless","badge":"UHD","title":"North Atlas - Harbour Nights (2019) [FLAC 16-bit, complete album with booklet]","size":412000000,"seeders":14}]}""",
            "/api/admin/discovery" => """{"artists":[{"name":"North Atlas","deezer_id":345912,"status":"verified"},{"name":"June Echo","status":"quarantined"},{"name":"Glass Harbor","status":"pending"}]}""",
            "/api/activity/online" => TakeOnline(),
            "/api/server/stats" or "/api/activity/stats" => """
                {"total_seconds":10800,"storage_total_bytes":107374182400,"storage_free_bytes":64424509440,
                 "wrapped_year":2026,"daily":[{"day":"2026-11-17","seconds":3600},{"day":"2026-11-18","seconds":7200}],
                 "wordle":[{"id":"june","name":"June","won":5,"current_streak":2,"average_guesses":3.5,"today":"won"}],
                 "profiles":[{"id":"fixture","name":"Alex","online":true,"seconds":7000,"month_seconds":7000,"watch_seconds":5400,"month_watch_seconds":5400,"week_watch_seconds":1800,"qualified_plays":41,"active_months":3,
                  "wrapped":{"songs_added":14,"total_minutes":116,"favourite_artist":"North Atlas","favourite_genre":"Indie rock","longest_streak_days":6,
                   "night_owl_share":0.25,"most_replayed_song":{"title":"Station Lights","artist":"North Atlas","replays":1},"mainstream_score":0.4,
                   "early_listeners":["Glass Harbor","Silver Current"],"chart_date":"2026-11-18"}},
                 {"id":"june","name":"June","seconds":3800,"month_seconds":3800,"watch_seconds":9000,"month_watch_seconds":9000,"week_watch_seconds":600,"qualified_plays":22,"active_months":2,
                  "wrapped":{"songs_added":7,"total_minutes":63,"favourite_artist":"June Echo","favourite_genre":"Ambient","longest_streak_days":4}},
                 {"id":"sam","name":"Sam","seconds":1800,"month_seconds":1800,"watch_seconds":0,"month_watch_seconds":0,"week_watch_seconds":0},
                 {"id":"robin","name":"Robin","seconds":600,"month_seconds":600,"watch_seconds":1200,"month_watch_seconds":1200,"week_watch_seconds":1200},
                 {"id":"kit","name":"Kit","seconds":300,"month_seconds":0,"watch_seconds":300,"month_watch_seconds":0,"week_watch_seconds":0}],
                 "records":[{"id":"streak","title":"Longest streak","owner":"fixture","user":"Alex","day":"2026-11-18","days":6}],
                 "jobs":[{"id":"job1","title":"Late Night Mix","kind":"playlist","state":"running","progress":38,"total":8,"processed":3}]}
                """,
            _ when path.EndsWith("/lyrics") => "{\"state\":\"synced\",\"lines\":[{\"t\":0,\"text\":\"Streetlights fade into the morning\"},{\"t\":12,\"text\":\"The first train crosses the river\"},{\"t\":24,\"text\":\"Clouds move over the northern hills\"},{\"t\":36,\"text\":\"Windows open on the avenue\"}]}",
            "/api/discovery" => JsonSerializer.Serialize(new { items = new[] { "Quiet Harbour", "The Skyline at Dawn", "Turning Point", "Paper Planes", "Signals", "Landmarks", "Late Return", "Sundown" }.Select((title, i) => new {
                id = $"42:{i + 1}", title, artist = new[] { "North Atlas", "Glass Harbor", "June Echo", "Silver Current" }[i % 4],
                cover = i == 3 ? null : $"https://art.fixture.test/release{i}.svg" }) }),
            _ => "{}"
        };
        return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
    }
}
