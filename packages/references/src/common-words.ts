/*
 * English words that are also written for their own meaning, so a record with
 * one of them as its whole name is often not meant: "Will you go?" Function
 * words, words that serve as first names, and the everyday nouns and verbs
 * that worlds use as titles. Plurals follow from the singular.
 */
const WORDS = `
a about above across after again against all alone along already also always am
an and another any anybody anyone anything are around as at away back be
because been before began behind being below beneath beside best better between
beyond both but by came can come could did do does done down during each early
either else enough even ever every everybody everyone everything far few first
for found from full further gave get give go gone good got great had half has
have he hello help her here hers him his how however i if in indeed inside
instead into is it its just keep kept knew know last late later least left less
let like little long look lost made make many may maybe me mean might mine more
most much must my near neither never new next no nobody none nor not nothing
now of off often old on once one only onto open or other our ours out outside
over own part past perhaps please put quite rather read real really right run
said same saw say see seem seen self several shall she should since so some
somebody someone something soon still such take tell than thank that the their
them then there these they thing think this those though through thus to today
together told tomorrow tonight too took toward towards true under until up upon
us very was way we well went were what when where whether which while who whole
whom whose why will with within without would yes yesterday yet you young your

two three four five six seven eight nine ten hundred thousand second third

monday tuesday wednesday thursday friday saturday sunday january february march
april june july august september october november december spring summer autumn
fall winter morning noon evening night midnight day week month year dawn dusk

amber angel art aurora autumn basil bay bear belle berry bill birch blaze bliss
bob booker brand breeze briar brook buck buddy bishop carol cash chance charity
chase chip christian cliff clay cole colt constance cook coral crystal daisy
dale dean destiny diamond dick don drew duke earl echo eden ember eve faith
fern finch fisher flint flora florence forest fox frank gale gene ginger glen
grace grant grey gray hank harmony harper hawk hazel heath heather henna holly
honor hope hunter iris ivory ivy jack jade jasper jay jewel josh joy justice
kit lane lark laurel leaf liberty lily major marina mark mason mat melody mercy
merry miles mike misty moss nick olive opal page parker patience pat pearl
penny pepper pierce piper poppy porter prudence raven ray reed reef rich ridge
river rob robin rocky rose rowan ruby rusty sage sandy scarlet serenity shepherd
sky skipper slate sparrow star stella stone storm sue sunny tanner temperance
terry thorn tiger trinity trip troy tucker ty verity victor viola violet wade
ward warren wilder willow wolf wren

abbey academy age agreement air alliance ambush ancient anger animal archer
armor army arrival arrow ash assassin attack autumn axe balance band bandit
bank banner bard baron barracks bastion battle beach beast beauty beginning
bell betrayal bird birth black blade blessing blight blood blue boat body bond
bone book border bow boy bread bridge brother brown builder burial butcher
calendar camp campaign canal capital captain caravan castle cat cathedral
cavern cave celebration center chain chamber change chaos chapel chapter charm
chief child choir church circle citadel city clan clock cloth cloud coast code
coin cold collapse colony color combat commander common compass conflict
conquest coronation council country coup court courage crafting creation creator
creature crew crime crossing crown crusade cult culture curse customs dagger
dance danger dark darkness daughter dead death debt defeat demon departure
depth desert devil discovery disaster disease doctor dog door doom dragon
dream drink driver drum dungeon dust duty eagle earth earthquake east echo
economy edge egg elder element elf emperor empire empress end enemy energy
engine engineer epilogue escape event evil exile exodus experiment explorer eye
factory faction fairy family famine farm farmer fate father fear feast festival
field fight fire fish fishing flag flame flood flower flute fog folk food force
forge fort fortress fortune founder founding foundry fountain freedom friend
frontier frost funeral future game garden garrison gate general ghost giant
gift girl glass god goddess gold golem governor grain grass grave graveyard
green ground guard guardian guide guild gun hall hammer hand harbor harvest hat
head healer healing heart heat heaven heir hell helmet herald herb hero hill
history holiday home honey horn horse hospital hotel house human hunger hunt
ice idea illness incident independence industry inn innocence insect
inspiration introduction invasion invention iron island jail journal journey
judge judgment jungle key kid killer king kingdom kitchen knife knight
knowledge labyrinth ladder lady lake lamp land language lantern law leader
legend legion lesson letter library life light lighthouse lightning line lion
lock lord love luck machine mage magic maiden man manor map market marriage
marsh mask massacre master maze meadow meal meat medicine meeting memory
merchant message messenger metal migration military mill mind miner mines mine
miracle mirror mission mist money monk monster monument moon mother mountain
mouse mud murder museum music mystery myth name nation nature necklace needle
nest news noble north oak oath ocean oil omen oracle orb order origin orphan
outpost owl pact paint painter palace paper park party passage path patrol
peace people philosophy phoenix physics pilgrim pilot pirate pit place plague
plain plan planet plant play player poem poet poison police politics pool port
portal power prayer present priest prince princess prison prisoner prologue
promise prophecy prophet protector purge pyramid quarry queen quest race radio
raid rain rainbow raven rebel rebellion red refuge religion rescue rest
restoration return reunion revolt revolution riddle ring rise ritual road robot
rock room root rope ruin rule ruler rune sacrifice sail sailor saint salt
sanctuary sand scholar school science scout scroll sea seal season secret
seed senate serpent servant settlement shadow shaman shard shell shield ship
shop shore shrine siege sign silence silver singer sister skeleton skull slave
sleep smith smoke smuggler snake snow society soldier son song sorcerer soul
sound south space spear speech spell spider spirit staff stage stair station
statue steel storage storyteller story stranger stream street strike student
summit sun surrender swamp sword symbol table tailor tavern tax teacher
technology temple test theater theft thief throne thunder tide timber time
tomb tool torch tower town trade tradition train traitor travel traveler
treasure treaty tree trial tribe tribute trick troll truce trust truth tunnel
twilight twin uncle union universe university valley vampire vault vessel
veteran victory village villain vision visitor voice void volcano vow voyage
wagon walker wall war warden warehouse warning warrior watch watcher water wave
wealth weapon weather wedding well west whale wheel whisper white widow wife
wild wind window wine wing winter wisdom wish witch witness wizard woman wonder
wood word work worker world worm wound writer writing yard zombie
`;

export const COMMON_WORDS: ReadonlySet<string> = new Set(
  WORDS.trim().split(/\s+/),
);
