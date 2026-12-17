using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace FamilyHub.App.Components;

// The family's shopping list and recipes (17 Dec 2026). The server (music_web/groceries.py) sorts items into aisles,
// merges an item added twice and remembers aisle moves; the app shows the list and sends changes.
public static partial class GroceryModels
{
    public sealed record Item(
        string Id, string Name, string Amount, string Aisle,
        [property: JsonPropertyName("added_by")] string AddedBy, bool Done, long Created,
        [property: JsonPropertyName("done_at")] long? DoneAt);

    public sealed record ListResponse(long Revision, bool Changed, Item[]? Items);
    public sealed record ItemResponse(long Revision, Item Item);
    public sealed record RevisionResponse(long Revision);
    public sealed record AddRecipeResponse(long Revision, int Added);

    public sealed record Ingredient(string Name, string Amount);

    public sealed record Recipe(
        string Id, string Title, int Portions, Ingredient[] Ingredients, string Notes,
        [property: JsonPropertyName("created_by")] string CreatedBy, long Updated);

    public sealed record RecipesResponse(Recipe[] Recipes);
    public sealed record CreatedResponse(string Id);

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

    // Recipe ingredients are written one per line, in the same form as a list entry.
    public static Ingredient[] ParseIngredients(string text) =>
        text.Split('\n').Select(line => line.Trim()).Where(line => line.Length > 0)
            .Select(SplitEntry).Select(entry => new Ingredient(Clip(entry.Name, 80), Clip(entry.Amount, 30))).Take(60).ToArray();

    public static string IngredientsText(IEnumerable<Ingredient> ingredients) =>
        string.Join('\n', ingredients.Select(ingredient => string.IsNullOrEmpty(ingredient.Amount) ? ingredient.Name : $"{ingredient.Amount} {ingredient.Name}"));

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
        if (unit == "g" && value >= 1000) (value, unit) = (value / 1000, "kg");
        else if (unit == "ml" && value >= 1000) (value, unit) = (value / 1000, "l");
        var number = Math.Round(value, 2).ToString("0.##", System.Globalization.CultureInfo.InvariantCulture);
        return unit.Length == 0 ? number : $"{number} {unit}";
    }

    private static string Clip(string text, int length) => text.Length <= length ? text : text[..length];

    // Each recipe gets its own colour and initial when it has no picture (lesson, 23 Nov 2026).
    public static int Hue(string title) => (int)((uint)title.Aggregate(17, (hash, letter) => unchecked(hash * 31 + char.ToLowerInvariant(letter))) % 12);

    public static string Initial(string title) => title.Trim() is { Length: > 0 } trimmed ? char.ToUpper(trimmed[0]).ToString() : "?";
}
