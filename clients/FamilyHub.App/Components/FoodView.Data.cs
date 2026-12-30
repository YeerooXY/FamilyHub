using FamilyHub.Client.Core;
using static FamilyHub.App.Components.FoodModels;

namespace FamilyHub.App.Components;

// What the diary's pages show and change: the days, the foods, what is being added, and the month.
public partial class FoodView
{
    private readonly Dictionary<DateOnly, Eaten[]> days = [];
    private DateOnly lastToday;
    private int monthRun;

    public DateOnly Day { get; private set; }
    public Eaten[]? Entries => days.GetValueOrDefault(Day);
    public IEnumerable<Eaten> At(DateOnly day) => days.GetValueOrDefault(day) ?? [];
    public Food[]? Foods { get; private set; }
    public Dictionary<string, string[]> Usual { get; private set; } = [];
    public FoodTarget? Target { get; private set; }
    public bool TargetKnown { get; private set; }
    public GroceryModels.Recipe[] Recipes { get; private set; } = [];

    // On a day to come everything is a plan and counts; on other days only what was eaten does.
    public static IEnumerable<Eaten> Counted(IEnumerable<Eaten> entries, DateOnly day) => day > Today ? entries : entries.Where(entry => !entry.Planned);

    private async Task Load()
    {
        var day = Day;
        await Task.WhenAll(LoadDay(day), LoadFoods(), LoadTarget(), LoadRecipes(), LoadPlan());
        if (tab == "month") await LoadMonth();
    }

    private async Task<T?> Read<T>(string path, bool own = true) where T : class
    {
        if (Session.Api is not { } api) return null;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));
            var answer = await api.RequestJsonAsync<T>(HttpMethod.Get, path, cancellationToken: timeout.Token, background: true);
            if (own) offline = false;
            return answer;
        }
        catch (Exception problem) when (!lifetime.IsCancellationRequested)
        {
            if (own && !offline) Session.Report("food", "read_failed", problem);
            if (own) offline = true;
            return null;
        }
        catch (OperationCanceledException) { return null; }
    }

    private async Task LoadDay(DateOnly day)
    {
        if (await Read<DayResponse>($"/api/food/day?day={day:yyyy-MM-dd}") is { } answer) days[day] = answer.Entries;
        await InvokeAsync(StateHasChanged);
    }

    private async Task LoadFoods()
    {
        if (await Read<FoodsResponse>("/api/food/foods") is not { } answer) return;
        (Foods, Usual) = (answer.Foods, answer.Usual ?? []);
        await InvokeAsync(StateHasChanged);
    }

    private async Task LoadRecipes()
    {
        if (await Read<GroceryModels.RecipesResponse>("/api/recipes?lang=" + Lang, own: false) is not { } answer) return;
        Recipes = answer.Recipes;
        await InvokeAsync(StateHasChanged);
    }

    // The target comes from the person's own Fitness setup and weigh-ins.
    private async Task LoadTarget()
    {
        if (Session.Api is not { } api) return;
        try
        {
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
            timeout.CancelAfter(TimeSpan.FromSeconds(10));
            Target = FoodDiary.Target(FitnessState.From(await api.GetFitnessAsync(null, timeout.Token)).AthleteOn(Today));
            TargetKnown = true;
        }
        catch (Exception problem) when (!lifetime.IsCancellationRequested) { Session.Report("food", "target_failed", problem); }
        catch (OperationCanceledException) { return; }
        await InvokeAsync(StateHasChanged);
    }

    public async Task GoTo(DateOnly day)
    {
        Day = day;
        StateHasChanged();
        await LoadDay(day);
    }

    // ---- filling a meal ----

    public string Meal { get; private set; } = "lunch";
    public List<Pick> Picked { get; } = [];
    public string Note { get; set; } = "";
    public bool Finding { get; private set; }
    public string? FindProblem { get; set; }
    public int Unread { get; private set; }
    public bool Adding { get; private set; }
    private CancellationTokenSource? finding;

    public Task OpenAdd(string meal, string opener)
    {
        if (meal != Meal || Shown.Kind == "day") Forget();
        Meal = meal;
        return Open(new("add", meal, opener), "food-add-title");
    }

    private void Forget()
    {
        finding?.Cancel();
        (Finding, Note, FindProblem, Unread) = (false, "", null, 0);
        Picked.Clear();
    }

    public double CountOf(Food food) => Picked.Find(pick => pick.Food.Id == food.Id)?.Amount / food.Amount ?? 0;

    // One tap is the usual amount once more.
    public void PickFood(Food food, int times = 1)
    {
        var place = Picked.FindIndex(pick => pick.Food.Id == food.Id);
        var amount = Math.Round((place < 0 ? 0 : Picked[place].Amount) + times * food.Amount, 2);
        if (amount <= 0.001) { if (place >= 0) Picked.RemoveAt(place); }
        else if (place < 0) Picked.Add(new(food, amount));
        else Picked[place] = Picked[place] with { Amount = amount };
        Announce(L["{0}: {1}", food.Label, amount <= 0.001 ? "0" : AmountOf(L, food.Unit, amount)].Value);
    }

    public async Task Find()
    {
        var note = string.Join(' ', Note.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
        if (Finding || note.Length < 2 || Session.Api is not { } api) return;
        finding?.Dispose();
        var run = finding = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        run.CancelAfter(TimeSpan.FromSeconds(60));
        (Finding, FindProblem) = (true, null);
        StateHasChanged();
        FoundResponse? found = null;
        try { found = await api.RequestJsonAsync<FoundResponse>(HttpMethod.Post, "/api/food/find", new { text = note }, run.Token); }
        catch (Exception problem) when (finding == run && !lifetime.IsCancellationRequested) { Session.Report("food", "find_failed", problem); }
        catch (Exception) { return; }
        if (finding != run || lifetime.IsCancellationRequested) return; // another meal was opened meanwhile
        Finding = false;
        if (found is not { Foods.Length: > 0 })
        {
            FindProblem = found is null ? "The lookup does not answer now. Pick from the places below, or add the food yourself." : "No food was found in this text. Write what you ate, for example 2 eggs and toast.";
            StateHasChanged();
            return;
        }
        Unread = found.Unread;
        Note = "";
        foreach (var pick in found.Foods.Select(Single))
        {
            // A food the family already has keeps its picture, price and corrected values.
            var known = Foods?.FirstOrDefault(food => Same(food, pick.Food)) is { } saved ? pick with { Food = saved } : pick;
            Picked.RemoveAll(other => known.Food.Id is not null && other.Food.Id == known.Food.Id);
            Picked.Add(known);
        }
        if (tab == "day" && Shown.Kind is "add" or "place") await OpenCheck("food-note");
        else
        {
            StateHasChanged();
            await Tell(L["Your foods are ready. Open the meal to add them."].Value);
        }
    }

    public Task OpenCheck(string opener) => Open(new("check", "", opener), "food-check-title");

    public void Repick(int place, Pick? pick)
    {
        if (place >= Picked.Count) return;
        if (pick is null) Picked.RemoveAt(place);
        else Picked[place] = pick;
        StateHasChanged();
    }

    // A combined food goes in at once, with whatever else is picked. When that fails it stays in the basket for another try.
    public Task AddSet(Food food, double[] amounts)
    {
        var pick = new Pick(food.With(amounts), 1, amounts);
        if (Picked.FindIndex(other => other.Food.Id == food.Id) is >= 0 and var place) Picked[place] = pick;
        else Picked.Add(pick);
        return AddPicked();
    }

    // Saves the new foods for the family, then writes everything into the meal. An entry that is sent twice counts once.
    public async Task AddPicked()
    {
        if (Adding || Picked.Count == 0) return;
        Adding = true;
        StateHasChanged();
        try
        {
            const string failure = "The foods could not be added. Try again.";
            var fresh = Picked.Where(pick => pick.Food.Id is null).ToArray();
            if (fresh.Length > 0)
            {
                if (await Send<FoodsResponse>(HttpMethod.Post, "/foods", new { foods = fresh.Select(pick => Sent(pick.Food)) }, failure, full: "There is no room for more foods. Delete some you no longer eat.") is not { } saved) return;
                for (var index = 0; index < fresh.Length; index++) Picked[Picked.IndexOf(fresh[index])] = fresh[index] with { Food = saved.Foods[index] };
                foreach (var food in saved.Foods) Keep(food);
            }
            sendIds ??= Picked.Select(_ => Guid.NewGuid().ToString("N")).ToArray();
            if (sendIds.Length != Picked.Count) sendIds = Picked.Select(_ => Guid.NewGuid().ToString("N")).ToArray();
            var items = Picked.Select((pick, index) => new { id = sendIds[index], food = pick.Food.Id, amount = pick.Amount, parts = pick.Parts }).ToArray();
            var (day, meal, planned) = (Day, Meal, Day > Today);
            if (await Send<EntriesResponse>(HttpMethod.Post, "/entries", new { day = $"{day:yyyy-MM-dd}", meal, items, planned }, failure,
                    gone: "One of these foods was deleted. Remove it and try again.", full: "This day is full.") is not { } answer) return;
            sendIds = null;
            days[day] = answer.Entries;
            Forget();
            await BackToDay($"food-plus-{meal}");
            Announce(L["Added"].Value);
            _ = LoadFoods(); // what is usual at this meal
        }
        finally { Adding = false; StateHasChanged(); }
    }

    private string[]? sendIds;

    private static object Sent(Food food) => new
    {
        name = food.Name, place = food.Place, brand = food.Brand, icon = food.Icon, unit = food.Unit, amount = food.Amount, values = food.Values, grams = food.Grams, cost = food.Cost,
        plants = food.Plants, about = food.About, rough = food.Rough, drink = food.Drink, sweetened = food.Sweetened, hu = food.Hu, parts = food.Parts?.Select(part => part.Amount)
    };

    private void Keep(Food food) => Foods = [.. (Foods ?? []).Where(other => other.Id != food.Id), food];

    // A recipe's portion is worked out by the server the first time it is eaten.
    public async Task<Food?> OfRecipe(string id)
    {
        if (await Send<FoodResponse>(HttpMethod.Post, $"/recipes/{id}", new { }, "This recipe's values could not be worked out now. Try again later, or add it as a food yourself.",
                gone: "This recipe was deleted.", seconds: 60) is not { } answer) return null;
        Keep(answer.Food);
        return answer.Food;
    }

    // ---- entries and foods ----

    public async Task<bool> ChangeEntry(Eaten entry, double amount, string meal, bool planned, bool fresh = false, double[]? parts = null)
    {
        if (await Send<GroceryModels.OkResponse>(HttpMethod.Put, $"/entries/{entry.Id}", new { amount, meal, planned, fresh, parts }, "The change could not be saved. Try again.",
                gone: "This was already removed on another device.") is null) return false;
        var food = fresh ? Foods?.FirstOrDefault(food => food.Id == entry.Food.Id) ?? entry.Food : parts is null ? entry.Food : entry.Food.With(parts);
        days[Day] = (Entries ?? []).Select(other => other.Id == entry.Id ? entry with { Amount = amount, Meal = meal, Planned = planned, Food = food } : other).ToArray();
        StateHasChanged();
        return true;
    }

    public async Task<bool> DropEntry(Eaten entry)
    {
        if (await Send<GroceryModels.OkResponse>(HttpMethod.Delete, $"/entries/{entry.Id}", null, "It could not be removed. Try again.", gone: "This was already removed on another device.") is null) return false;
        days[Day] = (Entries ?? []).Where(other => other.Id != entry.Id).ToArray();
        StateHasChanged();
        return true;
    }

    // Makes one food of several. Returns what went wrong, for the sheet it was asked from.
    public async Task<string?> Combine(string id, string name, string[] entries)
    {
        if (await Send<CombinedResponse>(HttpMethod.Post, "/combine", new { id, name, entries }, "The foods could not be combined. Try again.",
                gone: "These foods were changed on another device.", full: "Another food already has this name.") is not { } answer) return Problem();
        days[Day] = answer.Entries;
        Keep(answer.Food);
        StateHasChanged();
        _ = LoadFoods();
        return null;
    }

    public async Task<bool> Split(Eaten entry)
    {
        if (await Send<EntriesResponse>(HttpMethod.Post, $"/entries/{entry.Id}/split", new { }, "The foods could not be separated. Try again.", gone: "This was already removed on another device.") is not { } answer) return false;
        days[Day] = answer.Entries;
        StateHasChanged();
        return true;
    }

    // The last failure, shown in a sheet instead of on the page below it.
    private string Problem()
    {
        var problem = error ?? L["The foods could not be combined. Try again."].Value;
        error = null;
        return problem;
    }

    // Food pages: a new one goes straight into the meal's picks, a changed one replaces itself everywhere it is picked.
    public async Task<bool> SaveFood(Food food)
    {
        const string failure = "The food could not be saved. Try again.";
        Food saved;
        if (food.Id is { } id)
        {
            if (await Send<FoodResponse>(HttpMethod.Put, $"/foods/{id}", Sent(food), failure, gone: "This food was deleted.", full: "Another food already has this name.") is not { } changed) return false;
            saved = changed.Food with { Recipe = food.Recipe, Picture = food.Picture };
            for (var place = 0; place < Picked.Count; place++) if (Picked[place].Food.Id == id) Picked[place] = Picked[place] with { Food = saved };
        }
        else
        {
            if (await Send<FoodsResponse>(HttpMethod.Post, "/foods", new { foods = new[] { Sent(food) } }, failure, full: "There is no room for more foods. Delete some you no longer eat.") is not { } made) return false;
            saved = made.Foods[0];
            if (Shown.Food is { } draft && Picked.FindIndex(pick => ReferenceEquals(pick.Food, draft)) is >= 0 and var draftPlace) Picked[draftPlace] = Picked[draftPlace] with { Food = saved };
            else PickFood(saved);
        }
        Keep(saved);
        // Opened from something already eaten: that entry takes the corrected values too.
        if (corrected is { } entry && entry.Food.Id == saved.Id) await ChangeEntry(entry, entry.Amount, entry.Meal, entry.Planned, fresh: true);
        corrected = null;
        await Back();
        return true;
    }

    private Eaten? corrected;

    public Task OpenEditor(Food food, string opener, Eaten? entry = null)
    {
        corrected = entry;
        return Open(new("editor", food.Id ?? "new", opener, food), "food-editor-title");
    }

    public async Task<bool> DropFood(Food food)
    {
        if (await Send<GroceryModels.OkResponse>(HttpMethod.Delete, $"/foods/{food.Id}", null, "The food could not be deleted. Try again.", gone: "This food was deleted.") is null) return false;
        Foods = Foods?.Where(other => other.Id != food.Id).ToArray();
        Picked.RemoveAll(pick => pick.Food.Id == food.Id);
        var opener = tab == "month" ? "food-tab-month" : sections["day"].Count > 2 ? "food-back" : "food-tab-day";
        await Back(opener);
        await Tell(L["{0} deleted", food.Label].Value);
        return true;
    }

    // ---- the month ----

    public DateOnly Month { get; private set; }
    public DateOnly Chosen { get; private set; }
    public Dictionary<DateOnly, MonthDay>? MonthDays { get; private set; }

    // The month of a day, with that day chosen.
    public async Task ShowMonth(DateOnly day)
    {
        var month = new DateOnly(day.Year, day.Month, 1);
        if (month != Month) MonthDays = null;
        (Month, Chosen) = (month, day);
        StateHasChanged();
        await Task.WhenAll(LoadMonth(), LoadDay(day));
    }

    public async Task Choose(DateOnly day)
    {
        Chosen = day;
        StateHasChanged();
        if (!days.ContainsKey(day)) await LoadDay(day);
    }

    private async Task LoadMonth()
    {
        var run = ++monthRun;
        if (await Read<MonthResponse>($"/api/food/month?month={Month:yyyy-MM}") is not { } answer || run != monthRun) return;
        MonthDays = answer.Days;
        await InvokeAsync(StateHasChanged);
    }
}
