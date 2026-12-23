using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.JSInterop;

namespace FamilyHub.App.Components;

public partial class TreadmillView
{
    [Parameter, EditorRequired] public FitnessState State { get; set; } = default!;
    [Parameter] public EventCallback<bool> Running { get; set; }
    [Parameter] public CardioProgram? Program { get; set; }
    [Parameter] public EventCallback Finished { get; set; }
    [Parameter] public EventCallback Back { get; set; }
    /// <summary>Ends the workout without this cardio; only offered when it follows the lifting.</summary>
    [Parameter] public EventCallback Skip { get; set; }
    /// <summary>Called for every run, beep test and program saved here, so the other Fitness screens show it at once.</summary>
    [Parameter] public EventCallback<PendingFitness> Stored { get; set; }
    /// <summary>A saved program was deleted.</summary>
    [Parameter] public EventCallback<string> Removed { get; set; }

    static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(8);
    static readonly SpeedRange EditorSpeeds = new(0.5, 25, 0.1);
    static readonly InclineRange EditorInclines = new(0, 15, 0.5);
    readonly CardioProgramEditor editor = new();
    readonly List<FitnessEntry> programs = [];
    List<FitnessEntry> familyPrograms = [];
    TreadmillSession? treadmill;
    IBeepClock clock = new RealBeepClock();
    FitnessOutbox outbox = null!;
    CardioProgram loaded = new("", []);
    CardioProgram? runProgram;
    string? entryId, currentId, focus, saveState, panel;
    DateTimeOffset created;
    int selected = -1, programVersion;
    bool busy, starting, programsLoaded, programsFailed, disposed, beepOpen, manualRunning;
    TreadmillState seenState;

    // Body weight and age from the same snapshot as calories and the lift screen (the weigh-in trend, Athlete).
    Athlete Athlete => State.AthleteOn(DateOnly.FromDateTime(DateTime.Now));
    double Kg => Athlete.KgOrDefault;
    int? Age => Athlete.Age;
    bool Connected => treadmill?.State is TreadmillState.Ready or TreadmillState.Running;
    bool CanIncline => !Connected || treadmill!.CanSetIncline;
    SpeedRange Speeds => Connected ? treadmill!.Speeds with
    {
        MaxKmh = Math.Min(treadmill.Speeds.MaxKmh, Math.Max(treadmill.SpeedLimitKmh, treadmill.Speeds.MinKmh))
    } : EditorSpeeds;
    InclineRange Inclines => !CanIncline ? new(0, 0, 1) : Connected ? treadmill!.Inclines : EditorInclines;
    bool Dirty => editor.Name.Trim() != loaded.Name || !editor.Rows.Select(row => row.Block).SequenceEqual(loaded.Blocks);

    string Title(CardioProgram program) => program.Name.Length == 0 ? L["New program"].Value : program.Name;
    CardioBlock SupportedBlock(CardioBlock block) => !Connected ? block : block with
    {
        SpeedKmh = Math.Round(Math.Clamp(Speeds.Clamp(block.SpeedKmh), 0.5, 25), 1),
        InclinePercent = Math.Clamp(Inclines.Clamp(block.InclinePercent), 0, 15)
    };
    CardioProgram Supported(CardioProgram program) => Connected
        ? program with { Blocks = program.Blocks.Select(SupportedBlock).ToArray() } : program;

    protected override async Task OnInitializedAsync()
    {
        outbox = FitnessLocal.Runs(Session);
        treadmill = Services.GetService<TreadmillSession>();
        if (treadmill is not null)
        {
            seenState = treadmill.State;
            treadmill.Changed += TreadmillChanged;
        }
        clock = Services.GetService<IBeepClock>() ?? clock;
        var standard = TreadmillPrograms.Default;
        var program = Program ?? standard with { Name = L[standard.Name].Value };
        Load(program, null, default);
        await LoadPrograms();
        try { await FlushAsync(); } catch (Exception error) { Session.Report("treadmill", "flush_failed", error); }
    }

    void TreadmillChanged()
    {
        if (disposed || seenState == treadmill!.State) return;
        seenState = treadmill.State;
        _ = InvokeAsync(StateHasChanged);
    }

    FamilyHubApi Api => Session.Api ?? throw new InvalidOperationException();

    async Task LoadPrograms()
    {
        programsLoaded = false;
        programsFailed = false;
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            var mine = await Api.GetFitnessAsync("program", timeout.Token);
            var all = await Api.GetSharedProgramsAsync(timeout.Token);
            programs.Clear();
            programs.AddRange(mine);
            var own = programs.Select(entry => entry.Id).ToHashSet();
            familyPrograms = all.Where(entry => !own.Contains(entry.Id)).ToList();
        }
        catch (Exception error) { Session.Report("treadmill", "programs_load_failed", error); programsFailed = true; }
        programsLoaded = true;
        if (panel == "patterns") focus = programsFailed ? "tm-retry-library" : "tm-panel-title";
        if (!disposed) StateHasChanged();
    }

    async Task FlushAsync()
    {
        using var timeout = new CancellationTokenSource(RequestTimeout);
        await outbox.FlushAsync(entry => Api.SaveFitnessAsync(entry, timeout.Token), timeout.Token);
    }

    async Task<bool> SaveQueuedAsync(PendingFitness pending)
    {
        outbox.Add(pending);
        await InvokeAsync(() => Stored.InvokeAsync(pending));
        try { await FlushAsync(); }
        catch (Exception error) { Session.Report("treadmill", "save_failed", error); return false; }
        return outbox.Pending().All(entry => entry.Id != pending.Id);
    }

    async Task<bool> SavePattern(CardioProgram program)
    {
        entryId ??= PendingFitness.NewId();
        currentId = entryId;
        if (created == default) created = DateTimeOffset.UtcNow;
        try
        {
            var pending = FitnessRecords.Program(program, created, entryId);
            using var timeout = new CancellationTokenSource(RequestTimeout);
            await Api.SaveFitnessAsync(pending, timeout.Token);
            programs.RemoveAll(entry => entry.Id == pending.Id);
            programs.Insert(0, pending.ToEntry());
            loaded = program;
            await Stored.InvokeAsync(pending);
            return true;
        }
        catch (Exception error)
        {
            Session.Report("treadmill", "program_save_failed", error);
            saveState = "The program could not be saved. Try again.";
            return false;
        }
    }

    void SelectSection(int index) { if (!busy) selected = index; }
    // Safari does not focus a clicked button, so the arrow takes it and Escape still reaches the sheet.
    void StepSection(int index) { focus = index > selected ? "tm-section-after" : "tm-section-before"; SelectSection(index); }

    void Add()
    {
        if (busy) return;
        var source = selected >= 0 ? editor.Rows[selected].Block : TreadmillPrograms.Default.Blocks[0];
        if (editor.Add(SupportedBlock(source with { Repeats = 1 })) is null) return;
        selected = editor.Rows.Count - 1;
        focus = selected == 0 ? "tm-section-select" : "tm-add";
        saveState = null;
    }

    void Step((string Field, int Direction) change)
    {
        if (busy || selected < 0 || (change.Field == "incline" && !CanIncline)) return;
        var original = editor.Rows[selected].Block;
        var block = SupportedBlock(original);
        var updated = change.Field switch
        {
            "time" => original with { Seconds = Math.Clamp(original.Seconds + 30 * change.Direction, 10, 14400) },
            "speed" => original with { SpeedKmh = Math.Round(Math.Clamp(Speeds.Clamp(block.SpeedKmh + Math.Max(0.5, Speeds.StepKmh) * change.Direction), 0.5, 25), 1) },
            _ => original with { InclinePercent = Math.Clamp(Inclines.Clamp(block.InclinePercent + Math.Max(0.5, Inclines.StepPercent) * change.Direction), 0, 15) }
        };
        editor.Update(selected, updated);
        focus = $"tm-{change.Field}-{(change.Direction < 0 ? "down" : "up")}";
        saveState = null;
    }

    void Remove()
    {
        if (busy || selected < 0) return;
        editor.Remove(selected);
        panel = null;
        selected = Math.Min(selected, editor.Rows.Count - 1);
        focus = selected < 0 ? "tm-add" : "tm-section-select";
        saveState = null;
    }

    void Repeat(int at, int count, string control)
    {
        if (busy || !editor.SetRepeats(at, count)) return;
        focus = control;
        saveState = null;
    }

    void RepeatMore()
    {
        if (busy || !editor.RepeatMore(selected)) return;
        focus = "tm-repeat-more";
        saveState = null;
    }

    // One level easier or harder; null at a real limit.
    CardioProgram? ChangedLevel(int direction)
    {
        var heart = new TreadmillHeartEstimate(Age ?? 35, Athlete.Sex);
        return TreadmillPrograms.ChangeLevel(editor.Program, direction, Speeds, CanIncline ? Inclines : null, program => heart.Level(Supported(TreadmillPrograms.Expand(program).Program)), block => heart.AtMaximum(SupportedBlock(block)));
    }

    void ChangeLevel(int direction)
    {
        focus = direction > 0 ? "tm-level-up" : "tm-level-down";
        if (busy || ChangedLevel(direction) is not { } changed) return;
        for (var index = 0; index < changed.Blocks.Count; index++) editor.Update(index, changed.Blocks[index]);
        saveState = null;
    }

    // A saved program keeps its new name at once; other changes to it still wait for Start.
    async Task<bool> RenameProgram(string name)
    {
        saveState = null;
        if (entryId is not null)
        {
            busy = true;
            StateHasChanged();
            try { if (!await SavePattern(loaded with { Name = name })) return false; }
            finally { busy = false; }
        }
        editor.Name = name;
        return true;
    }

    void Load(CardioProgram program, string? id, DateTimeOffset when)
    {
        programVersion++;
        editor.Load(program);
        loaded = editor.Program;
        entryId = currentId = id;
        created = when;
        selected = editor.Rows.Count > 0 ? 0 : -1;
        saveState = null;
    }

    void NewProgram()
    {
        if (busy) return;
        Load(new(L["New program"].Value, []), null, default);
        ClosePanel();
        focus = "tm-add";
    }

    void UseEntry(FitnessEntry entry)
    {
        if (busy) return;
        var mine = programs.Any(own => own.Id == entry.Id);
        Load(entry.ToCardioProgram(), mine ? entry.Id : null, mine ? entry.When : default);
        currentId = entry.Id;
        ClosePanel();
    }

    async Task DeleteProgram()
    {
        if (busy || entryId is not { } id) return;
        busy = true;
        saveState = null;
        StateHasChanged();
        try
        {
            using var timeout = new CancellationTokenSource(RequestTimeout);
            try { await Api.DeleteFitnessAsync(id, timeout.Token); }
            catch (FamilyHubApiException error) when (error.StatusCode == (int)System.Net.HttpStatusCode.NotFound) { }
            programs.RemoveAll(program => program.Id == id);
            await Removed.InvokeAsync(id);
            // The next program takes its place, and the list shows what is left.
            if (programs.FirstOrDefault() is { } next) Load(next.ToCardioProgram(), next.Id, next.When);
            else Load(TreadmillPrograms.Default with { Name = L[TreadmillPrograms.Default.Name].Value }, null, default);
            panel = "patterns";
            focus = "tm-panel-title";
        }
        catch (Exception error)
        {
            Session.Report("treadmill", "program_delete_failed", error);
            saveState = "The pattern could not be removed. Try again.";
            focus = "tm-ask-ok";
        }
        finally { busy = false; StateHasChanged(); }
    }

    string? RunIssue(CardioProgram program, bool valid)
    {
        if (treadmill is null) return "Treadmill control is available in the Android and iPhone apps.";
        if (NeedsConnection) return null;
        if (!CardioProgramEditor.ValidRunWeight(Kg)) return "Cardio results support body weights from 20 to 300 kg.";
        if (!valid) return null;
        var fullRun = Supported(TreadmillPrograms.WithWarmup(program));
        if (fullRun.TotalSeconds > CardioProgramEditor.MaxRunSeconds) return "A cardio run can last up to 12 hours.";
        if (fullRun.Kilocalories(Kg) > CardioProgramEditor.MaxRunKcal)
            return "Shorten the program to keep the estimate within 20,000 kcal.";
        return null;
    }

    bool NeedsConnection => treadmill is not null && !Connected;

    // Connect on the main button searches at once and hands over to Start; the menu's Connect stays open for the belt controls.
    bool findNow;
    void Connect() { if (busy) return; findNow = true; panel = "connect"; focus = "tm-panel-title"; }
    void TreadmillConnected() { if (!findNow) return; ClosePanel(); }
    Task SkipCardio() => BlockExit ? Task.CompletedTask : Skip.InvokeAsync();

    async Task Start()
    {
        var program = editor.Program;
        var plan = Supported(TreadmillPrograms.Expand(program).Program);
        if (busy || manualRunning || NeedsConnection || !CardioProgramEditor.ValidProgram(program) || RunIssue(plan, true) is not null) return;
        busy = starting = true;
        saveState = null;
        try
        {
            if (Dirty && !await SavePattern(program)) return;
            if (disposed || NeedsConnection || RunIssue(plan, true) is not null) return;
            runProgram = TreadmillPrograms.WithWarmup(plan);
        }
        finally
        {
            busy = starting = false;
            if (runProgram is null) focus = "tm-start";
        }
    }

    async Task Done()
    {
        if (Program is not null && Finished.HasDelegate) { await Finished.InvokeAsync(); return; }
        runProgram = null; focus = "tm-start";
    }

    bool BlockExit => busy || manualRunning;
    Task GoBack() => BlockExit ? Task.CompletedTask : Back.InvokeAsync();

    Task ManualRunning(bool running)
    {
        manualRunning = running;
        return Running.InvokeAsync(running);
    }

    const string HeartZoneKey = "treadmill-heart-zone";
    string? heartZone = LoadHeartZone();
    HeartRateTarget? HeartTarget => HeartRateControl.Target(heartZone, Age ?? 35);

    static string? LoadHeartZone()
    {
        try { var zone = Preferences.Default.Get<string?>(HeartZoneKey, null); return HeartRateControl.Zones.Contains(zone) ? zone : null; }
        catch (Exception) { return null; }
    }

    void SetHeartZone(string? zone)
    {
        heartZone = zone;
        try { if (zone is null) Preferences.Default.Remove(HeartZoneKey); else Preferences.Default.Set(HeartZoneKey, zone); } catch (Exception unexpected) { Session.Report("treadmill", "treadmill_view_unexpected_1", unexpected); }
        focus = "tm-heart-" + (zone ?? "off");
    }

    void Toggle(string name)
    {
        if (BlockExit) return;
        panel = name;
        focus = name == "sections" ? "tm-sheet-title" : "tm-panel-title";
    }

    void ClosePanel()
    {
        if (BlockExit || panel is null) return;
        // One step up: Connect and the heart rate target go back to the program, unless Connect came from the main button.
        var tool = !findNow && panel is ("connect" or "heart");
        focus = findNow ? "tm-start" : tool ? "tm-tab-" + panel : panel switch { "sections" => "tm-section-select", "program" => "tm-program-open", _ => "tm-tab-patterns" };
        findNow = false;
        panel = tool ? "program" : null;
    }

    void OnKey(Microsoft.AspNetCore.Components.Web.KeyboardEventArgs key) { if (key.Key == "Escape") ClosePanel(); }
    void OpenBeep() { if (!BlockExit) { ClosePanel(); beepOpen = true; focus = "tm-beep-back"; } }
    void CloseBeep() { beepOpen = false; panel = "patterns"; focus = "tm-beep"; }

    protected override async Task OnAfterRenderAsync(bool firstRender)
    {
        if (focus is not { } id) return;
        focus = null;
        try { await JS.InvokeVoidAsync("familyhub.focus", id); }
        catch (JSDisconnectedException) { }
    }

    public void Dispose()
    {
        disposed = true;
        if (treadmill is not null) treadmill.Changed -= TreadmillChanged;
    }
}
