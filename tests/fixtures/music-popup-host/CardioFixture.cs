using FamilyHub.App.Components;
using FamilyHub.Client.Core;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Rendering;

namespace MusicPopupHost;

public sealed class CardioFixture : ComponentBase
{
    [Inject] public TreadmillSession Treadmill { get; set; } = null!;

    protected override Task OnInitializedAsync() => Treadmill.ConnectAsync("fixture-treadmill");

    protected override void BuildRenderTree(RenderTreeBuilder builder)
    {
        builder.OpenElement(0, "section");
        builder.AddAttribute(1, "class", "fit-page");
        builder.OpenComponent<TreadmillView>(2);
        builder.AddAttribute(3, "State", new FitnessState { LastKg = 72 });
        builder.CloseComponent();
        builder.CloseElement();
    }

    public static void Map(WebApplication app)
    {
        app.MapGet("/fixture/cardio/entries/{kind}", (string kind) => Results.Json(FitnessStoreFixture.List(kind)));
        app.MapPost("/fixture/cardio/hills", () =>
        {
            var program = new CardioProgram("Hill intervals",
                [new(480, 4, 2), new(600, 5, 5), new(720, 5.5, 8), new(600, 7, 11), new(480, 4.5, 3)]);
            var entry = FitnessRecords.Program(program, DateTimeOffset.UtcNow, new string('b', 32));
            FitnessStoreFixture.Put(entry.Id, $$"""{"kind":"program","at":{{entry.At}},"data":{{entry.DataJson}}}""");
        });
        app.MapPost("/fixture/cardio/weights", () =>
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            FitnessStoreFixture.Put(new string('a', 32), $$$"""{"kind":"weighin","at":{{{now - 100}}},"data":{"kg":65}}""");
            FitnessStoreFixture.Put(new string('b', 32), $$$"""{"kind":"weighin","at":{{{now - 50}}},"data":{"kg":79}}""");
        });
    }
}
