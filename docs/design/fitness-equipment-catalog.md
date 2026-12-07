# Fitness equipment catalog (6 Dec 2026)

The full list of equipment the Fitness app should be able to support, compiled from gym-chain, manufacturer and home-gym guides (PureGym, David Lloyd, Life Fitness, Rep Fitness, Rogue, Body-Solid, Garage Gym Reviews, BarBend, Breaking Muscle) and the exercise library. The setup list shows items in alphabetical order of the shown name, in the active language.

Status:
- **Live**: in `EquipmentCatalog`, has a picture, offered in the setup list and Settings.
- **Next**: wanted next; needs a picture (Meshy, dark tile style as the existing ones), a Hungarian name and, where useful, exercises that need it.
- **Later**: valid, rarer or gym-only. Add when the exercise library needs it.

The server allowlist (`music_web/fitness_profile.py`, `EQUIPMENT`) must list every Live id.

## Free weights and bars

| Id | English | Hungarian | Status |
|---|---|---|---|
| barbell | Barbell | Súlyzórúd | Live |
| ez-bar | EZ curl bar | Hajlított rúd | Live |
| trap-bar | Trap bar | Trap bar (hatszögletű rúd) | Live |
| plates | Plates | Tárcsák | Live |
| dumbbell | Dumbbells | Kézisúlyzók | Live |
| kettlebell | Kettlebells | Kettlebell | Live |
| adjustable-dumbbell | Adjustable dumbbells | Állítható kézisúlyzó | Next |
| swiss-bar | Swiss (football) bar | Multigrip rúd | Later |
| safety-squat-bar | Safety squat bar | Biztonsági guggolórúd | Later |
| cambered-bar | Cambered bar | Íves rúd | Later |
| axle-bar | Axle bar | Vastag rúd | Later |
| technique-bar | Technique bar | Technikai rúd | Later |
| mini-barbell | Mini barbell | Mini súlyzórúd | Later |
| collars | Collars | Rúdzár | Later |
| sandbag | Sandbag | Homokzsák | Next |
| weight-vest | Weight vest | Súlymellény | Next |
| ankle-weights | Ankle and wrist weights | Boka- és csuklósúly | Later |
| slam-ball | Slam ball | Slam labda | Later |
| medball | Medicine ball | Medicinlabda | Live |
| landmine | Landmine attachment | Landmine rögzítő | Next |
| weight-plate-storage | Plate tree | Tárcsatartó | Never (not used for training) |

## Racks, benches and stands

| Id | English | Hungarian | Status |
|---|---|---|---|
| rack | Squat or power rack | Guggolóketrec | Live |
| bench | Bench | Pad | Live |
| adjustable-bench | Adjustable (incline) bench | Dönthető pad | Next (flat or adjustable question in setup) |
| half-rack | Half rack or squat stand | Guggolóállvány | Later |
| rig | Rig or platform | Rig, emelőplatform | Later |
| preacher-bench | Preacher curl bench | Scott-pad | Later |
| hyper-bench | Back extension bench (45 degree, roman chair) | Hátfeszítő pad | Later |
| decline-bench | Decline bench | Lejtős pad | Later |
| ghd | Glute-ham developer | GHD pad | Later |
| hip-thrust-bench | Hip thrust bench | Csípőemelő pad | Later |
| landmine-station | Landmine station | Landmine állomás | Later |

## Machines and cables

| Id | English | Hungarian | Status |
|---|---|---|---|
| smith | Smith machine | Smith-gép | Live |
| cable | Cable station | Csigasor | Live |
| machine | Selectorized machines | Gépek | Live |
| legpress | Leg press | Lábtoló | Live |
| functional-trainer | Functional trainer (dual cable) | Funkcionális edző | Next |
| lat-pulldown | Lat pulldown | Lehúzógép | Next (today inside machines) |
| seated-row | Seated row | Evezőgép (ülő) | Next (today inside machines) |
| chest-press | Chest press | Mellprés gép | Later |
| pec-deck | Pec deck or rear delt fly | Pec deck | Later |
| shoulder-press-machine | Shoulder press machine | Vállprés gép | Later |
| leg-extension | Leg extension | Lábfeszítő gép | Later |
| leg-curl | Leg curl | Lábhajlító gép | Later |
| hack-squat | Hack squat | Hack guggoló | Later |
| pendulum-squat | Pendulum squat | Inga guggoló | Later |
| hip-abductor | Hip abductor and adductor | Csípőtávolító és -közelítő gép | Later |
| calf-machine | Calf raise machine | Vádligép | Later |
| assisted-pullup | Assisted pull-up and dip machine | Segített húzódzkodógép | Later |
| t-bar-row | T-bar row | T-rúd evezés | Later |
| plate-loaded-row | Plate-loaded row or press | Tárcsás gép | Later |
| reverse-hyper | Reverse hyper | Fordított hiperextenzió | Later |
| belt-squat | Belt squat | Övsquat gép | Later |
| glute-kickback | Glute kickback machine | Farizomgép | Later |
| ab-crunch-machine | Ab crunch machine | Hasprés gép | Later |

## Bodyweight and calisthenics

| Id | English | Hungarian | Status |
|---|---|---|---|
| pullup-bar | Pull-up bar | Húzódzkodórúd | Live |
| dip-bars | Dip bars | Korlát | Live |
| rings | Gymnastic rings | Gyűrűk | Live |
| wallbars | Wall bars | Bordásfal | Live |
| suspension | Suspension trainer | Függesztett edző (TRX) | Live |
| parallettes | Parallettes | Parallettes | Next |
| push-up-bars | Push-up handles | Fekvőtámasz fogantyú | Next |
| ab-wheel | Ab wheel | Hasgörgő | Live |
| captains-chair | Captain's chair or power tower | Hasprés-húzódzkodó torony | Later |
| climbing-rope | Climbing rope | Mászókötél | Later |
| gymnastics-bar | Gymnastic (stall) bar | Tornaszerrúd | Later |
| slant-board | Slant board | Lejtős deszka | Later |

## Small gear and mobility

| Id | English | Hungarian | Status |
|---|---|---|---|
| bands | Resistance bands | Ellenállásgumi | Live |
| mini-bands | Mini loop bands | Mini gumiszalag | Next |
| tube-bands | Tube bands with handles | Fogantyús gumikötél | Later |
| mat | Exercise mat | Tornaszőnyeg | Live |
| rope | Jump rope | Ugrókötél | Live |
| swissball | Yoga or stability ball | Jógalabda | Live |
| roller | Foam roller | Henger | Live |
| battle-rope | Battle ropes | Battle rope | Live |
| box | Plyo box | Ugrálódoboz | Live |
| step | Aerobic step | Step pad | Later |
| balance-board | Balance board or disc | Egyensúlyozó deszka | Later |
| bosu | Bosu ball | Bosu labda | Later |
| agility-ladder | Agility ladder | Gyorsasági létra | Later |
| cones | Cones and hurdles | Bóják, akadályok | Later |
| gliders | Sliders (gliding discs) | Csúszókorong | Later |
| lacrosse-ball | Massage ball | Masszírozó labda | Later |
| massage-gun | Massage gun | Masszázspisztoly | Never (not training gear) |
| yoga-block | Yoga block and strap | Jógatégla | Later |
| grip-trainer | Hand gripper | Kézizom erősítő | Later |
| lifting-straps | Lifting straps | Emelőheveder | Later |
| lifting-belt | Lifting belt | Súlyemelő öv | Later |
| chalk | Chalk | Magnézium | Never |
| sled | Sled (prowler) | Tolószán | Later |
| tire | Tire and sledgehammer | Gumiabroncs és kalapács | Later |
| farmer-handles | Farmer's walk handles | Farmer's walk fogantyú | Later |
| clubbell | Clubbell or macebell | Buzogány | Later |
| sandbell | Sandbell | Sandbell | Later |
| punching-bag | Punching bag and gloves | Boxzsák és kesztyű | Later |
| speed-bag | Speed bag | Gyorsütő | Later |

## Cardio machines

Kept in the treadmill and cardio apps for now. Add as owned items when plans suggest cardio.

| Id | English | Hungarian | Status |
|---|---|---|---|
| treadmill | Treadmill | Futópad | Live in the Treadmill app |
| bike | Exercise bike | Szobabicikli | Later |
| spin-bike | Indoor cycling bike | Spinning bicikli | Later |
| elliptical | Elliptical (cross trainer) | Elliptikus tréner | Later |
| rower | Rowing machine | Evezőpad | Later |
| stair-climber | Stair climber | Lépcsőzőgép | Later |
| arc-trainer | Arc trainer | Arc tréner | Later |
| ski-erg | SkiErg | Sífutó gép | Later |
| air-bike | Air bike | Légbicikli | Later |
| versaclimber | Vertical climber | Mászógép | Later |
| walking-pad | Walking pad | Sétapad | Later |

## How the list behaves

- Every card in the setup list belongs to one colour family: weights, machines, bars and straps, small gear.
- Presets: Gym ticks almost all Live items except rings, suspension trainer, battle ropes and wall bars. Home ticks dumbbells, bench, bands, pull-up bar, mat, kettlebells and jump rope. Bodyweight only ticks nothing. Every tick is editable.
- Ordering: alphabetical by the shown name in the active language.
- Weight questions only exist for the barbell with plates and for dumbbells. Machines need only a picture; kettlebells, EZ bar, trap bar, smith, cable and leg press use default weights until the user changes them.
- New items need: picture, Hungarian name, server allowlist entry, family colour, and at least one exercise that uses them or a plan suggestion.
