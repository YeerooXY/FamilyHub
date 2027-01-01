using System.Text;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace FamilyHub.App.Components;

// The family's shopping list, recipes and dinners (17 and 24 Dec 2026). The server (music_web/groceries.py, recipe_routes.py)
// sorts items into aisles, reads recipe lines and web pages, and remembers what is at home; the app shows it and sends changes.
public static partial class GroceryModels
{
    // Product is the one it was added as on the Shop screen, Count how many presses of + its amount is.
    public sealed record Item(
        string Id, string Name, string Amount, string Aisle,
        [property: JsonPropertyName("added_by")] string AddedBy, bool Done, long Created,
        [property: JsonPropertyName("done_at")] long? DoneAt,
        [property: JsonPropertyName("done_by")] string? DoneBy = null,
        string? Product = null, int Count = 0, bool Picture = false);

    public sealed record ListResponse(long Revision, bool Changed, Item[]? Items, Shopper[]? Shoppers = null, Ask[]? Asks = null, string[]? Usual = null);

    // Who is at the shop, and who was asked to go. Times are in milliseconds.
    public sealed record Shopper(string User, long Started);
    public sealed record Ask(string User, string By, long At);
    public sealed record AsksResponse(Ask[]? Asks);
    public sealed record TripResponse(long Revision, Shopper[]? Shoppers = null, Ask[]? Asks = null);

    // A receipt from a shop.
    public sealed record Bill(string Id, DateOnly Day, int Total, string Shop, string User);
    public sealed record BillsResponse(Bill[] Bills);

    // "8 450", "8.450 Ft" and "8450,00" are 8450; null when it is no amount.
    public static int? ForintsTyped(string typed)
    {
        var plain = Regex.Replace(typed, @"[,.]\d{1,2}\s*(?:Ft)?\s*$|Ft|[\s.,]", "", RegexOptions.IgnoreCase);
        return int.TryParse(plain, System.Globalization.NumberStyles.None, System.Globalization.CultureInfo.InvariantCulture, out var total) && total is > 0 and <= 10_000_000 ? total : null;
    }

    // The list on this device, with the ticks the server does not have yet.
    public sealed record KeptList(Item[] Items, Dictionary<string, bool> Ticks, Shopper[] Shoppers, bool StartOwed);

    public sealed record ItemResponse(long Revision, Item Item);
    public sealed record RevisionResponse(long Revision);
    public sealed record OkResponse(bool Ok);
    public sealed record AddRecipeResponse(long Revision, int Added);

    // Note is for the cook ("finely chopped"); the shopping list and the prices use the name and the amount.
    public sealed record Ingredient(string Name, string Amount, string? Note = null);

    // Home holds the places of the ingredients that are at home.
    public sealed record Recipe(
        string Id, string Title, int Portions, Ingredient[] Ingredients, string Notes,
        [property: JsonPropertyName("created_by")] string CreatedBy, long Updated,
        string? Source = null, string? Picture = null, int[]? Home = null, string[]? Meals = null, int? Minutes = null);

    public sealed record RecipesResponse(Recipe[] Recipes);

    // How a recipe is cooked (music_web/recipe_steps.py). At is the minute a step starts, or null while nobody has timed it;
    // Uses holds the places of the ingredients that go in first here; Open says that the server can still time the steps.
    public sealed record Guide(int? Minutes, GuideStep[] Steps, bool Open, GuideValues? Values = null, double? Rating = null)
    {
        // Steps that start together stand side by side, two in a row.
        [JsonIgnore] public IEnumerable<GuideStep[]> Rows => Steps.Select((step, index) => (step, index)).GroupBy(pair => pair.step.At ?? -1 - pair.index).SelectMany(group => group.Select(pair => pair.step).Chunk(2));
    }
    public sealed record GuideStep(int? At, string Place, string Text, string[] Shapes, string[] Raw, int[] Uses);
    public sealed record GuideValues(double Kcal, double Protein, double Carbs, double Fat);

    // "320 g penne, 2 onions (finely chopped)", for the chosen portions.
    public static string Told(Recipe recipe, IEnumerable<int> places, int portions) => string.Join(", ", places.Where(place => place < recipe.Ingredients.Length).Select(place => recipe.Ingredients[place])
        .Select(entry => $"{AmountFor(recipe, entry, portions).Replace(' ', '\u00a0')} {entry.Name}".Trim() + (entry.Note is { Length: > 0 } note ? $" ({note})" : ""))); // "2 tbsp" stays on one line

    public static string AmountFor(Recipe recipe, Ingredient entry, int portions) => portions == recipe.Portions ? entry.Amount : ScaleAmount(entry.Amount, (double)portions / recipe.Portions);
    public sealed record SavedRecipe(string Id, Recipe? Recipe);
    public sealed record ReadRecipe(string Title, int Portions, Ingredient[] Ingredients, string Notes, string Source, string Picture);
    public sealed record ReadResponse(string? Saved, ReadRecipe? Recipe, string? Reason);

    // A recipe on its way to the book: new (Id null) or changed. The device keeps it until it is saved or discarded.
    public sealed record RecipeDraft(
        string Key, string? Id, string Title, int Portions, string Ingredients, string Notes, string Source, string Picture, string? Reason = null)
    {
        [JsonIgnore] public bool Empty => string.IsNullOrWhiteSpace(Title + Ingredients + Notes) && Picture.Length == 0;
    }

    // Shop order, as the server sends it. Labels are catalogue keys.
    public static readonly (string Id, string Label)[] Aisles =
    [
        ("produce", "Produce"), ("meat", "Meat and fish"), ("dairy", "Dairy and eggs"), ("bakery", "Bakery"),
        ("pantry", "Pantry"), ("frozen", "Frozen"), ("drinks", "Drinks"), ("household", "Household"), ("other", "Other")
    ];

    public static string AisleLabel(string id) => Aisles.FirstOrDefault(aisle => aisle.Id == id).Label ?? "Other";

    // "2 l milk", "milk 2 l", "500g flour" and "milk" all become a name and an amount, so one field adds both.
    [GeneratedRegex(@"^(?<amount>\d+(?:[.,/]\d+)?\s*(?:kg|dkg|g|l|dl|cl|ml|db|pcs|tbsp|tsp|cup|cups|ek|kk|csomag|doboz)?)\s+(?<name>.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex AmountFirst();

    [GeneratedRegex(@"^(?<name>.+?)\s+(?<amount>\d+(?:[.,/]\d+)?\s*(?:kg|dkg|g|l|dl|cl|ml|db|pcs|tbsp|tsp|cup|cups|ek|kk|csomag|doboz)?)$", RegexOptions.IgnoreCase)]
    private static partial Regex AmountLast();

    public static (string Name, string Amount) SplitEntry(string text)
    {
        var trimmed = string.Join(' ', text.Split(' ', StringSplitOptions.RemoveEmptyEntries));
        if (AmountFirst().Match(trimmed) is { Success: true } first) return (first.Groups["name"].Value, Tidy(first.Groups["amount"].Value));
        if (AmountLast().Match(trimmed) is { Success: true } last) return (last.Groups["name"].Value, Tidy(last.Groups["amount"].Value));
        return (trimmed, "");
    }

    // "500g" reads as "500 g", matching the server's amounts.
    private static string Tidy(string amount) => Regex.Replace(amount.Trim(), @"^(\d+(?:[.,/]\d+)?)(\p{L})", "$1 $2");

    // The editor shows an ingredient as a line, "2 onions, finely chopped", and the server reads the lines back.
    public static string IngredientsText(IEnumerable<Ingredient> ingredients) =>
        string.Join('\n', ingredients.Select(entry => $"{entry.Amount} {entry.Name}".Trim() + (string.IsNullOrEmpty(entry.Note) ? "" : ", " + entry.Note)));

    public static string[] Lines(string text) => text.Split('\n').Select(line => line.Trim()).Where(line => line.Length > 0).ToArray();

    // The method as steps; a number someone typed in front is left out, because the page numbers them itself.
    public static string[] Steps(string notes) => Lines(notes).Select(line => Regex.Replace(line, @"^\d{1,2}[.)]\s+", "")).ToArray();

    // The recipes whose name holds every typed word, whatever its accents or capitals.
    public static bool Matches(string title, string words) => Fold(title) is var name && Fold(words).Split(' ', StringSplitOptions.RemoveEmptyEntries).All(name.Contains);

    public static Recipe[] Matching(Recipe[]? recipes, string words) => (recipes ?? []).Where(recipe => Matches(recipe.Title, words)).ToArray();

    // Names of days and months in the app's language, whatever the device is set to.
    public static System.Globalization.CultureInfo Words(bool hungarian) => System.Globalization.CultureInfo.GetCultureInfo(hungarian ? "hu-HU" : "en-GB");

    public static string Clip(string text, int length) => text.Length <= length ? text : text[..length];

    // A recipe amount for another number of portions, as the server works it out (groceries_aisles.scale_amount):
    // whole things round to halves and never to nothing, kg and l take over from 1000 g and ml, free text stays.
    [GeneratedRegex(@"^\s*(?<number>\d+/\d+|\d+(?:[.,]\d+)?)\s*(?<unit>[^\d\s].*)?$")]
    private static partial Regex Quantity();

    public static string ScaleAmount(string amount, double factor)
    {
        if (Quantity().Match(amount ?? "") is not { Success: true } match) return amount ?? "";
        var text = match.Groups["number"].Value;
        var value = text.Contains('/') && text.Split('/') is [var top, var bottom] && int.Parse(bottom) != 0
            ? (double)int.Parse(top) / int.Parse(bottom) : double.Parse(text.Replace(',', '.').Split('/')[0], System.Globalization.CultureInfo.InvariantCulture);
        var unit = match.Groups["unit"].Value.Trim();
        (unit, var multiplier) = unit.ToLowerInvariant() switch
        {
            "kg" => ("g", 1000.0), "dkg" => ("g", 10.0), "l" or "liter" => ("ml", 1000.0), "dl" => ("ml", 100.0), "cl" => ("ml", 10.0),
            "g" or "gram" or "gramm" => ("g", 1.0), "ml" => ("ml", 1.0), _ => (unit, 1.0)
        };
        value *= multiplier * factor;
        if (unit.Length == 0) value = Math.Max(0.5, Math.Round(value * 2) / 2);
        else if (unit is ("g" or "ml") && value >= 10) value = Math.Round(value);
        if (unit == "g" && value >= 1000) (value, unit) = (value / 1000, "kg");
        else if (unit == "ml" && value >= 1000) (value, unit) = (value / 1000, "l");
        var number = Math.Round(value, 2).ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        return unit.Length == 0 ? number : $"{number} {unit}";
    }

    // The server's key for a name (groceries_aisles.fold): lower case without accents, single spaces.
    public static string Fold(string text) =>
        string.Join(' ', new string(text.Normalize(NormalizationForm.FormKD).Where(char.IsAscii).ToArray()).ToLowerInvariant().Split(' ', StringSplitOptions.RemoveEmptyEntries));

    // The web address someone pasted, with or without https in front; null for anything else.
    public static string? Link(string text)
    {
        var trimmed = text.Trim();
        if (trimmed.Length > 2000 || trimmed.Any(char.IsWhiteSpace)) return null;
        if (!trimmed.Contains("://", StringComparison.Ordinal)) trimmed = Regex.IsMatch(trimmed, @"^(?:[\w-]+\.)+[a-z]{2,}/\S", RegexOptions.IgnoreCase) ? "https://" + trimmed : "";
        return Uri.TryCreate(trimmed, UriKind.Absolute, out var link) && link.Scheme is "http" or "https" && link.Host.Contains('.') ? trimmed : null;
    }

    // A pasted recipe, or a shared link with words around it, rather than the name of a dish.
    public static bool Told(string text) =>
        Link(text) is null && (text.Trim().Length > 120 || text.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Length > 1 || text.Contains("https://", StringComparison.OrdinalIgnoreCase));

    public static string Site(string? source) => Uri.TryCreate(source, UriKind.Absolute, out var link) && link.Scheme is "http" or "https" ? Regex.Replace(link.Host, "^(?:www|m)\\.", "") : "";

    // Each recipe gets its own colour and initial when it has no picture (lesson, 23 Nov 2026).
    public static int Hue(string title) => (int)((uint)title.Aggregate(17, (hash, letter) => unchecked(hash * 31 + char.ToLowerInvariant(letter))) % 12);

    public static string Initial(string title) => title.Trim() is { Length: > 0 } trimmed ? char.ToUpper(trimmed[0]).ToString() : "?";
}
