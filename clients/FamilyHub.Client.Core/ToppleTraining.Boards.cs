namespace FamilyHub.Client.Core;

// The strategies of Topple from newbie to expert, two for each level, with four boards each (docs/GAME-TRAINING.md). A search found the boards and
// TrainingChecks proves that each one needs its strategy.
// Each board: the floor from top to bottom, with the signs of ToppleBoard, and the tile the block stands on.
public static partial class ToppleTraining
{
    public static readonly IReadOnlyList<TrainingStrategy> Strategies =
    [
        new("stand-lie", 0, "Stand and lie", "Bring the block into the hole.", "The block covers one tile standing and two lying. It has to stand to drop into the hole.",
        [
            "##X###/######/######/######|3,2",
            "#####/#####/#####/##X##/#####|0,2",
            "#####/#####/#####/####X|0,1",
            "#####X/######/######/######|3,2"
        ]),
        new("sideways", 0, "Roll sideways", "Bring the block into the hole.", "A lying block rolled sideways moves one tile and stays lying.",
        [
            ".###/.##./X###|0,3",
            ".###/..##/..##/#X##|0,1",
            ".###/###./#X#.|1,2",
            "#../##X/###/###|2,0"
        ]),
        new("thirds", 1, "Every third tile", "Bring the block into the hole.", "In a straight line the block stands up on every third tile. Count the tiles to the hole.",
        [
            ".###/###X|1,0",
            "X######|0,6",
            "X######/#....#.|0,6",
            ".#.#./###X#/#.#../####./#####|4,3"
        ]),
        new("lanes", 1, "Change lanes", "Bring the block into the hole.", "When the hole is not on a third tile, roll sideways while the block lies to change lanes.",
        [
            "###./###./##X#|0,2",
            "##../##../###X/#.#.|2,1",
            "#X#/###/##.|1,0",
            "####/.###/..##/...X/..##|4,3"
        ]),
        new("back", 2, "Back from the hole", "Bring the block into the hole.", "Start at the hole. The block has to lie on the two tiles next to it, so find the way there.",
        [
            "##./###/#X#|1,0",
            "####/###./#X#.|0,0",
            "...X/..##/..##/###./###.|1,2",
            "..##./X###./#####|1,2"
        ]),
        new("weak", 2, "Cross weak tiles", "Bring the block into the hole.", "Weak tiles hold a lying block and break under a standing one.",
        [
            "#~#/~##/#.~/.~X|1,2",
            "#~#./###~/#X~.|1,0",
            "~X##./#~#~~/.###.|1,0",
            "..#../.##~X/.~###/~#~..|2,2"
        ]),
        new("bridge", 3, "Switch and bridge", "Bring the block into the hole.", "A touch on the switch lowers the bridge. The next touch raises it again.",
        [
            ".##=/#oX./##=.|2,1",
            "..o##/...##/.####/##=##/X##..|0,4",
            "...#../o.##../#.X=##/#####./#...#=|3,0",
            "..####./.######/##.=o##/=#...#./X#.....|1,2"
        ]),
        new("detour", 3, "Go around", "Bring the block into the hole.", "When the block arrives lying the wrong way, take it around a loop and come back.",
        [
            "...#/..##/####/X###|2,2",
            ".####/.#X##/###../.#...|1,1",
            "#X#/###/###|2,1",
            "###.../###.../####../.###X#/.#....|4,1"
        ]),
        new("lifts", 4, "Lifts", "Bring the block into the hole.", "A block that stands up on a lift comes out of the other one.",
        [
            "...#/.##O/X###/.##./..O.|1,2",
            "...##O/..###X/...###/O.....|2,4",
            "..O./X##./###./O###|3,1",
            ".##../###../.##../.OX#./.#O##|4,4"
        ]),
        new("fewest", 4, "The fewest moves", "Bring the block into the hole.", "Reach the hole in {0} moves.",
        [
            ".###/#X##/####|1,0",
            ".#####/~#X#../.##~../.#~.../..#...|0,5",
            ".###.../####.../.#####./...##X#/....##./....#..|4,4",
            ".#../.###/##X#/###~|1,2"
        ])
    ];
}
