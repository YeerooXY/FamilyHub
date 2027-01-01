using System.Text.Json;
using static FamilyHub.App.Components.GroceryModels;
using static FamilyHub.App.Components.GroceryPriceModels;

namespace FamilyHub.App.Components;

// The recipe book as every page of Groceries sees it (24 Dec 2026): one list of recipes with what a portion costs and what is
// at home, and the recipes that are not saved yet. A change on one page shows on the others.
public sealed class GroceryBook(GroceriesView host)
{
    private const int MostDrafts = 12;
    private readonly SemaphoreSlim marking = new(1);
    private readonly Dictionary<string, int> chosenPortions = [];
    private readonly Dictionary<string, PricesResponse> shopping = [];
    private Dictionary<string, PortionPrice> portionPrices = [];
    private bool loading, keeping;
    private int shoppingRun;

    // ---- recipes ----

    public Recipe[]? Recipes { get; private set; }
    public bool Failed { get; private set; }

    // What is typed above the recipes, so it is still there on the way back from one.
    public string Filter { get; set; } = "";

    // The link or the text that is being read.
    public string? Reading { get; private set; }

    public Recipe? Find(string? id) => Recipes?.FirstOrDefault(recipe => recipe.Id == id);

    public PortionPrice? Portion(string id) => portionPrices.GetValueOrDefault(id);

    public async Task Load()
    {
        if (loading) return;
        loading = true;
        var answer = await host.Send((api, token) => api.RequestJsonAsync<RecipesResponse>(HttpMethod.Get, "/api/recipes?lang=" + host.Lang, null, token), null);
        loading = false;
        Failed = answer is null && Recipes is null;
        Recipes = answer?.Recipes ?? Recipes;
        host.Refresh();
        if (answer is not null) await LoadPortionPrices();
    }

    // Prices come after the recipes; the cards are useful without them.
    public async Task LoadPortionPrices()
    {
        if (Recipes is not { Length: > 0 }) return;
        var answer = await host.Send((api, token) => api.RequestJsonAsync<PortionsResponse>(HttpMethod.Get, "/api/recipes/prices", null, token), null);
        if (answer is null) return;
        portionPrices = answer.Prices;
        host.Refresh();
    }

    // Reads a recipe page into a recipe to look over and save. A slow site takes up to half a minute, so the person may have
    // gone on to something else by then: the recipe waits among the ones that are not saved yet.
    public async Task Read(string link, bool told = false)
    {
        if (Reading == link) return;
        Reading = link;
        host.Refresh();
        var answer = await host.Send((api, token) => api.RequestJsonAsync<ReadResponse>(HttpMethod.Post, "/api/recipes/read", told ? new { text = link } : new { link }, token),
            told ? "The recipe could not be read. Try again." : "The page could not be read. Check the link and try again.", seconds: 75);
        if (Reading != link) return;
        Reading = null;
        if (answer is null) { host.Refresh(); return; }
        Filter = "";
        if (answer.Saved is { } saved)
        {
            await Load();
            await host.RecipeRead(saved, null);
        }
        else if (answer.Recipe is { } read)
        {
            var draft = new RecipeDraft(NewKey(), null, read.Title, read.Portions, IngredientsText(read.Ingredients), read.Notes, read.Source, read.Picture, answer.Reason);
            KeepDraft(draft);
            await host.RecipeRead(null, draft);
        }
    }

    public void StopReading() => Reading = null;

    public async Task<Recipe?> Save(RecipeDraft draft)
    {
        // A line that was left alone keeps its ingredient as it is; the server reads the ones that were typed.
        var known = new Dictionary<string, Ingredient>();
        foreach (var entry in Find(draft.Id)?.Ingredients ?? []) known[IngredientsText([entry])] = entry with { Note = entry.Note ?? "" };
        var body = new
        {
            title = draft.Title.Trim(), portions = draft.Portions, notes = draft.Notes.Trim(), source = draft.Source, picture = draft.Picture,
            ingredients = Lines(draft.Ingredients).Select(line => known.TryGetValue(line, out var entry) ? (object)entry : line).ToArray()
        };
        var saved = await host.Send((api, token) => draft.Id is { } id
                ? api.RequestJsonAsync<SavedRecipe>(HttpMethod.Put, $"/api/recipes/{id}", body, token)
                : api.RequestJsonAsync<SavedRecipe>(HttpMethod.Post, "/api/recipes", body, token),
            "The recipe could not be saved. Try again.", gone: "This recipe was deleted on another device.", full: "The recipe book is full. Delete a recipe first.");
        if (saved?.Recipe is not { } recipe) return null;
        DropDraft(draft.Key);
        shopping.Remove(recipe.Id);
        guides.Remove(recipe.Id);
        chosenPortions.Remove(recipe.Id);
        Recipes = (Recipes ?? []).Where(other => other.Id != recipe.Id).Append(recipe).OrderBy(other => Fold(other.Title), StringComparer.Ordinal).ToArray();
        _ = LoadPortionPrices();
        return recipe;
    }

    public async Task<bool> Delete(Recipe recipe)
    {
        var gone = await host.Send((api, token) => api.RequestJsonAsync<OkResponse>(HttpMethod.Delete, $"/api/recipes/{recipe.Id}", null, token), "The recipe could not be deleted. Try again.", gone: "This recipe was deleted on another device.");
        if (gone is null) { _ = Load(); return false; }
        Recipes = Recipes?.Where(other => other.Id != recipe.Id).ToArray();
        DropDraft(recipe.Id);
        return true;
    }

    // ---- what is at home, and shopping for one recipe ----

    // A tick belongs to the thing, so it shows in every recipe that uses it. When it cannot be sent, the tick goes back.
    public async Task MarkHome(string name, bool home)
    {
        Mark(name, home);
        await marking.WaitAsync(); // one at a time, so a tick and its undoing arrive in that order
        var saved = await host.Send((api, token) => api.RequestJsonAsync<OkResponse>(HttpMethod.Put, "/api/recipes/home", new { name, home }, token), "What is at home could not be saved. Try again.");
        marking.Release();
        if (saved is null) Mark(name, !home);
    }

    private void Mark(string name, bool home)
    {
        var key = Fold(name);
        Recipes = Recipes?.Select(recipe =>
        {
            var places = Enumerable.Range(0, recipe.Ingredients.Length).Where(index => Fold(recipe.Ingredients[index].Name) == key).ToArray();
            return places.Length == 0 ? recipe : recipe with { Home = home ? (recipe.Home ?? []).Union(places).ToArray() : (recipe.Home ?? []).Except(places).ToArray() };
        }).ToArray();
        host.Refresh();
    }

    public int PortionsOf(Recipe recipe) => chosenPortions.GetValueOrDefault(recipe.Id, recipe.Portions);

    public void ChoosePortions(string recipe, int portions) => chosenPortions[recipe] = portions;

    public PricesResponse? Shopping(string id) => shopping.GetValueOrDefault(id);

    // What buying the unticked ingredients costs. Only the newest answer counts: ticks and portions change quickly.
    public async Task<bool> LoadShopping(string id)
    {
        if (Find(id) is not { } recipe) return false;
        var run = ++shoppingRun;
        var answer = await host.Send((api, token) => api.RequestJsonAsync<PricesResponse>(HttpMethod.Get,
            $"/api/recipes/{id}/prices?portions={PortionsOf(recipe)}&skip={string.Join(',', recipe.Home ?? [])}", null, token), null);
        if (run != shoppingRun) return true;
        if (answer is not null) shopping[id] = answer;
        host.Refresh();
        return answer is not null;
    }

    // ---- how it is cooked ----

    private readonly Dictionary<string, (long Updated, Guide Guide)> guides = [];
    private readonly HashSet<string> timing = [];

    public Guide? GuideOf(Recipe recipe) => guides.TryGetValue(recipe.Id, out var kept) && kept.Updated == recipe.Updated ? kept.Guide : null;

    // The steps are being timed; the ones on screen are numbered until then.
    public bool Timing(string id) => timing.Contains(id);

    // The steps as they are, and once for each recipe the same with times. False when the server did not answer.
    public async Task<bool> LoadGuide(Recipe recipe)
    {
        var path = $"/api/recipes/{recipe.Id}/guide?lang={host.Lang}";
        if (GuideOf(recipe) is not { } guide)
        {
            if (await host.Send((api, token) => api.RequestJsonAsync<Guide>(HttpMethod.Get, path, null, token), null) is not { } first) return false;
            guides[recipe.Id] = (recipe.Updated, guide = first);
            host.Refresh();
        }
        if (!guide.Open || !timing.Add(recipe.Id)) return true;
        host.Refresh();
        var timed = await host.Send((api, token) => api.RequestJsonAsync<Guide>(HttpMethod.Post, path, new { }, token), null, seconds: 75);
        timing.Remove(recipe.Id);
        guides[recipe.Id] = (recipe.Updated, timed ?? guide with { Open = false });
        host.Refresh();
        return true;
    }

    // ---- not saved yet ----

    private RecipeDraft[] drafts = [];

    public IReadOnlyList<RecipeDraft> NewDrafts => drafts.Where(draft => draft.Id is null && !draft.Empty).ToArray();

    // A changed recipe's draft goes by the recipe's own ID.
    public RecipeDraft? Draft(string? key) => drafts.FirstOrDefault(draft => draft.Key == key);

    // Someone changed this recipe here and has not saved it.
    public bool Unsaved(Recipe recipe) => Draft(recipe.Id) is { } draft && draft != DraftOf(recipe);

    public static string NewKey() => Guid.NewGuid().ToString("N");

    public static RecipeDraft DraftOf(Recipe recipe) =>
        new(recipe.Id, recipe.Id, recipe.Title, recipe.Portions, IngredientsText(recipe.Ingredients), recipe.Notes, recipe.Source ?? "", recipe.Picture ?? "");

    public async Task LoadDrafts()
    {
        try { drafts = JsonSerializer.Deserialize<RecipeDraft[]>(await host.StoredDrafts()) ?? []; }
        catch (JsonException) { }
        host.Refresh();
    }

    // Every change is kept at once here and within a second on the device, also while someone keeps typing.
    public void KeepDraft(RecipeDraft draft)
    {
        drafts = drafts.Where(other => other.Key != draft.Key).Prepend(draft).Take(MostDrafts).ToArray();
        if (!keeping) _ = KeepSoon();
    }

    public void DropDraft(string key)
    {
        drafts = drafts.Where(draft => draft.Key != key).ToArray();
        if (!keeping) _ = KeepSoon();
    }

    private async Task KeepSoon()
    {
        keeping = true;
        await Task.Delay(TimeSpan.FromSeconds(1));
        await KeepNow();
    }

    public async Task KeepNow()
    {
        if (!keeping) return;
        keeping = false;
        await host.StoreDrafts(JsonSerializer.Serialize(drafts.Where(draft => !draft.Empty)));
    }
}
