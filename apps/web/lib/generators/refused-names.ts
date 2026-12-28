import { hashOf } from "./random";

/*
 * Names no generator may give: slurs and crude words, real peoples, faiths
 * and extremist groups, and well-known works, characters, and brands.
 *
 * The word lists are written so that few of these can form at all. This is
 * the net below them, so an entry only costs another draw. The entries are
 * hashes because the repository is public and nobody should have to read a
 * list of slurs in it. To add one, put `hashOf(word).toString(36)` in the
 * list, with the word in lower case and without spaces, articles, or marks.
 */

const entries = (list: string) => new Set(list.trim().split(/\s+/));

/** Refused as a word of a name, or as neighboring words read together. */
const WHOLE = entries(`
101dk4c 1040drb 104i9wk 105cphl 105ktmv 106lb7z 10748qe 1096576 10acyp5
10docvw 10dros7 10gb78t 10gnilu 10hbqac 10jldem 10nj943 10nqe5q 10untbq
10vvp7m 10w411u 10wlfni 10xihbf 10ynlbb 10yzs8e 10zlkg6 110cfp7 110l0k6
1118jiv 1148iua 116q1uh 117lirm 118j7d1 11a37hg 11afv0q 11ce16u 11ezyt0
11j78od 11mqbgl 11palkp 11s919i 11sfdz7 11sx6ip 11wxono 11xs4a5 11zag91
1214fx0 121sfhd 12282sl 122jyje 122kmm1 1236pxa 129bsuu 129q1vb 12amrsk
12evnsi 12jljpe 12nxall 12puiis 12rsac5 12sinnh 12tcv82 12vgiab 12z59vc
131dyi5 131mklk 134qh68 135k5d 136gk2d 136z93n 137yw0x 139yxdt 13d1iik 13dn43z
13eeidv 13en2b9 13gbrty 13hctkx 13i9ms8 13imbvr 13jarbx 13jb0dt 13jtden
13kd7ot 13plhte 13rk92g 13sg9em 13ukwqt 13vqg1f 13yl14k 145kn95 1468dz5
146cc7j 1479pdb 147dkhl 147rhhr 14bz779 14fkbtf 14g0czt 14l1few 14lhyrp
14mipuw 14uknts 14vad8 14w6nzo 14yzhut 1523hgc 152c38c 155garz 1574rv6 157bpup
15b1ich 15br5ld 15bvwt9 15f4je2 15fvo3p 15kiws3 15mz6y3 15ndwab 15qojne
15rlgf1 15scwfh 15thzhk 15wtlk0 15wv286 15yfo3t 15zhxa5 1633gki 16437mb
166d00i 166srnm 168e9k 168j5sb 169werd 16cyylz 16g7o3n 16h2obh 16h7max 16hao27
16iakjy 16ics0w 16ii9zm 16ik7sh 16jf6u5 16jyqtx 16kiaje 16mwata 16n3ff1
16o6rij 16onach 16psuct 16q10rc 16tk45c 16tu8qi 16vjj8g 16wcng9 16xgpsd
171qt3b 1720h05 1735dqo 173rxsi 174r89t 1751lz 1777uq4 177er4c 1785mp6 178722i
179gl3o 17blf88 17c5s5p 17csh1b 17czzlb 17endh8 17etuer 17i0c2 17ku84p 17leodj
17lluo3 17mda9n 17n31hw 17nynot 17qdbun 17qnvk6 17rns84 17sw7ck 17uonoq
17v8t7o 17vh8vb 18081q5 1818xh8 182rbvj 183quf3 185gn3n 188vfve 18f92hz
18f9x81 18k320q 18k8xqq 18kg7af 18lg8y0 18mqhb6 18otvnx 18ppsmd 18sr8oh
18u1c0s 18u94gm 18w7a7m 18wx0al 18yxyyv 1924p1t 192aknu 197ucdv 1980u68
198swft 19dmk05 19eh2yo 19emzgj 19jd7df 19l45ap 19m08e0 19mshvh 19n1bdn
19o7sz0 19rcjj 19rwpet 19udiba 19v0c0e 19wxnry 19x3vw8 19zvf43 1a2g22p 1a4fntg
1a6eaj9 1a8zvtj 1afm2y0 1afpri2 1ai88i4 1an6qrt 1anplnz 1aou96q 1apdqq2
1aq0o4i 1asuw1p 1at3kyz 1avte2w 1axourj 1ayivl2 1aymgj2 1azav9o 1b0cv4p
1b20c5s 1b3a9ff 1b3qdx6 1b6kqtr 1b8b3sz 1b9ei9x 1bajvp6 1banuxp 1bcxnq0
1bdg0yq 1be5rpo 1bei7f9 1bhchc6 1binbgb 1blvgqc 1bm2ba 1bnrlbq 1bpdqzl 1bqhbht
1bra9bu 1bvftda 1bx939o 1bxbdau 1byxe6b 1bzt8yt 1bzwobj 1c0i03i 1c34wvy
1c3asxu 1c4bnxw 1c5fbmi 1c84g08 1c8mj25 1c8y20p 1cbgzxl 1cdtzht 1cfvqax
1ciza6o 1cjvvph 1cmxyab 1cnhv5f 1cpc1dl 1cq95kf 1cqbzld 1crntys 1cuncfa
1cvm1nr 1cwa4ow 1cy04v3 1d0obh9 1d1ppzw 1d3u52m 1d5ybto 1d8x19u 1dbdx6k
1dc4cjp 1dcvbvv 1ddoja5 1dglv66 1di80m1 1djhkbl 1dk7482 1dkfzcs 1dlosoo
1dlvnns 1dnioxl 1dnuahd 1do1ps1 1doclaf 1doppeb 1drag52 1duju00 1dxd318
1dzlfei 1e321ro 1e97kxe 1e9dps8 1efrhtp 1eg6spp 1egavk5 1eh4j17 1emq8iv
1eo29j1 1ep7yfu 1epk005 1ercxax 1etr7ih 1ewyjyb 1ezko0n 1f13xwr 1f2ipay
1faea2b 1fas1ny 1fbg58u 1fcbu2d 1fdgk6w 1fe2xht 1fehxtc 1fh94eg 1fhvyou
1fla36w 1flad1y 1fnapcq 1fo3lf0 1fo8x9s 1fq25oh 1fsxyfe 1ftevls 1fwtpxw
1fy6fd5 1fy6ggn 1fytowf 1fz3rbn 1g4r3jf 1g76008 1g7luvr 1g854dz 1g85yc6
1g9il19 1gaiub8 1gawbpc 1gboqho 1gcvthe 1gjknjx 1gkz5c1 1glasfw 1gn3oj7
1godax1 1gqyp30 1gtfxd4 1gu9e0i 1gvjcao 1h0wx5c 1h486qh 1h5ebz2 1he61mc
1hgf6bl 1hjmnyq 1hpzul3 1hqkq6w 1htag4j 1htcpx1 1i0ey15 1i1jrda 1i2s9l8
1i60j0k 1i6y6o6 1ia79kw 1icgcc4 1if5nub 1ihhxdj 1ihtay 1imapc9 1in3uuu 1iterlp
1iushli 1ivvj1m 1iynrgy 1j0cxk9 1j0eef5 1j1kwod 1j3p6ou 1j8db50 1jbm44n
1jbx44h 1je8sxg 1jefjco 1jfkjj2 1jfzj0r 1jg0b0x 1jibmt 1jittzo 1jl7qoy 1jnvr6d
1jo4l2c 1jor9rb 1jpkpg0 1jq0gxv 1jqw0qg 1js7m5r 1jsjzbc 1jtls70 1jtzmcx
1jub8dx 1juzjci 1jvuqw5 1jwz535 1jxmwrl 1k1rgfo 1k4n8h8 1k93oar 1kajca0
1kc9nqa 1kd3n2c 1ke2ry5 1kex5ux 1kgie6j 1kgwfi2 1kho7lr 1kkzf58 1knjqm4
1knvsy3 1kopde3 1kp0e4d 1kqdyjx 1kri4cx 1ks65o1 1kvfyf8 1l0s33v 1l21g8l
1l25inp 1l2z6ft 1l5y5td 1l6rj62 1l8vcb2 1l9hk8j 1lbuhto 1lckbkh 1ld6dhj
1lf19i7 1lfvraj 1lh4cfr 1lk7ld3 1lkzhpt 1llq1ur 1lvhpwa 1lvxyaa 1lzm7of
1lzueg3 1m17w43 1m1s0pu 1m6zbo 1m768du 1ma2kve 1mada17 1mazmcr 1menkyq 1mh66ym
1mil4fy 1mjncyz 1mmgjcs 1mnte35 1monf3d 1mov0o5 1mqve7s 1mrt670 1msoj6w
1mtzxqz 1muzaxv 1mvumsx 1mz3kb6 1mzvs9l 1n08y9r 1n0gbtq 1n2470u 1n3n6lb
1n7908r 1nfwzfe 1ngn4fs 1nimxaf 1njxb1x 1nmn41y 1nn9ej8 1notqel 1npmt3z 1npuis
1nqu4as 1nrmwy8 1nvvn12 1nx35hr 1nxh5e2 1o1hlp1 1o1lqwp 1o21unz 1o3jfo9
1o5izae 1o8313f 1o9ukc8 1ocd81p 1ocs8dk 1oe4pq1 1ogqgnx 1oipled 1oirmzp
1ojclgc 1ojxjvi 1olfgo4 1olxtdj 1on0gnc 1ongl9g 1oqemy5 1orfv8t 1orkmrx
1os9h42 1otbyg 1ou7ev 1owt4lu 1owt4rq 1oy6sy6 1p1uv49 1p3kel8 1pc3ngy 1pcg33z
1pe98ze 1pfdhis 1pg53w2 1ph5sj9 1phdibs 1pnplen 1ppo730 1ps55si 1puxaqg
1pw64ec 1px4hlw 1q09zgg 1q0xays 1q1cc2i 1q1ku3c 1q1v3ar 1q2b94f 1q3hj52
1q55yyb 1q58k9a 1q9t825 1q9th6o 1qc2hiv 1qe1ryz 1qe8w2w 1qjl7g1 1qlents
1qlmn4b 1qp8t09 1qqrhre 1qss7ao 1qss9oa 1qt4ba9 1qtj7ht 1qv7f1d 1r0gclo
1r0q734 1r1ccvp 1r3pr7n 1r7pu6q 1r8ddu1 1r8k3b 1r9hi0h 1rbe7ug 1rd07dn 1re2yr9
1revru5 1rfh7ql 1rfq2sd 1rfr6c4 1rgv3kh 1rjhr6y 1rjipqz 1rl2glz 1rnsalw
1rsdhx7 1rsrgfv 1rv29rf 1ry5exy 1rzdvdv 1rzy407 1s1pgce 1s2whx4 1s36th4
1s3tpdk 1s474wi 1s4zy2s 1s92a9e 1saxuls 1sbbymz 1sc8uho 1sch3zb 1shn7fs
1siwg1k 1sm6vk3 1snrtdf 1spj5t6 1sq77mz 1stecay 1su8f0j 1sy0ubq 1t1xs53
1t2mg9e 1t3pn3y 1t480pi 1t9c2a8 1t9wkhz 1tav9wq 1tca42 1tn16hb 1tqi41z 1trjspt
1tss1ge 1tu6jz6 1tubxve 1tvvu5z 1tw5lra 1txwdob 1tz4kdx 1u06g6x 1u2bax8
1u84mce 1uaup4n 1ubmu64 1ueuks2 1uf37xu 1uj9a6z 1ujn2g7 1ull9h3 1um3b1v
1upycom 1ur7rvh 1url6v3 1ut6gfo 1utqz0w 1uuyz6s 1uz9prp 1uzxydl 1v0a1tm
1v2muz3 1v2perk 1v300sh 1v3xm20 1v5kbp5 1v6mo1a 1v73x2q 1v7p2w2 1v9nir8
1v9ru7m 1vb3ero 1vgj9iw 1vib1k 1vlrsme 1vm1412 1vnkad1 1voayuh 1vq5luw 1vraprt
1vte7ch 1vtioe1 1vtowi7 1vuphes 1vxxp2q 1w7c8dw 1wa2rjk 1wa9umk 1wbdj08
1wfnhou 1whskug 1whv09r 1wktobu 1wmcdgk 1wmusdi 1wnr00y 1wod7wo 1wq7rg 1wrwfih
1wuxxwl 1wyxkpq 1x1qakc 1x4b5ck 1x5beg4 1x626av 1x6y0cl 1x98ezg 1xdigst
1xdsv2g 1xfh08r 1xifnkp 1xjsbuy 1xk81ah 1xmfv8z 1xnb3j3 1xognqg 1xoncgf
1xqujim 1xw197c 1xymw23 1xyrua2 1xzmfoi 1y0zg9 1y1pk5v 1y40kn0 1y4q7gp 1y5cqwn
1y9t1r4 1ycbij3 1yhp51m 1yjgybl 1yks54s 1yogw8d 1yom2sy 1yqj8h2 1yqshqd
1yqv0tu 1yudriu 1ywp2k 1yxcfey 208mrh 20jjon 222naa 24pvx1 250c6y 283s1w
2avi6w 2dm5fp 2eh13y 2hya1m 2hyvdx 2jliry 2mq10e 2n1846 2nnkoc 2ols2g 2svlvt
2tpa4e 2vspz0 2wg98e 2wzsg2 2yf6b6 2z4g4s 2zl35b 304i0l 327h5k 33bjcn 35q2h7
390wot 3a2zwq 3apq34 3ccywu 3ch8xi 3cofki 3crvbw 3ezk4j 3f7bpi 3hmd9u 3m3v8j
3ngfpx 3peqyt 3qvo5p 3tdk2a 3xjqg6 3yis97 3yvee6 3zcu18 3zky4r 40fdvk 40o49m
40tjoq 41l84b 41xip9 45hqbc 48bkfe 4aqaam 4avjbk 4e1ply 4fccqy 4gmuce 4gs5g7
4hjiyb 4iv53u 4j0m0x 4l9k31 4ldnal 4naoab 4q12d0 4saca8 4w3ib0 4y46zx 4yxmm5
51qqy0 57i73m 5ft9ju 5h13uc 5hglfa 5hui69 5j41l 5keuvo 5kl94a 5pe3a8 5pv9i6
5smf3g 5w0j51 5w8xo7 5wga14 5yile2 5z70ts 611deh 63iiu2 640aha 65i54l 665t92
66k1j3 66zemr 68dxj0 6apzs5 6ej4zi 6fn0gj 6g8ut6 6i3qe2 6ichpm 6ihw0r 6ixvno
6kw50h 6kzcfi 6nyfpq 6pb1il 6pzbm6 6r05ry 6sn73j 6vp526 6x1b7d 6ya78n 71nabr
74n0qx 756au5 76d30k 76jy7s 777xls 7e4tm0 7fbhnp 7hnozb 7i1t5t 7im5hc 7j97zb
7kjrda 7nha9a 7okff 7qbh4x 7qfbob 7vyh2d 7y4djt 7zi0x 80a9k4 81661e 81q8rh
840mgb 85ohfu 85oqyr 88aln2 8b3b1z 8ezm55 8fmtkf 8fnjfd 8gw4cw 8l14l6 8l4uav
8m64rk 8n9820 8u50sc 8ze58x 914xrs 93d481 956g7n 95dd0q 9ajcx4 9av1yb 9c13l4
9chorx 9cniv8 9de54j 9ea0bn 9eduk5 9epqb5 9fjx80 9gsm7o 9ih9ud 9jl49j 9ll82a
9lqk9l 9mxzqj 9n7rga 9n9y37 9qk7gm 9rvjw7 9ulcl 9veckq 9x4bb9 a0fc5s a1h91g
a2da3e a2jqzj a681r4 a6yu56 a93eiz aa92in aawr7v abgpim ad12h1 aff9i0 afs13b
agu6zy ai13il akzob1 as1wo8 asl7el avhj85 awoqiw b0wx75 b14ng2 b1ap5t b1fg22
b7hed8 balg8q baq75z bc4t90 bcd9l4 bdr0o bg4mak bgxlmv binldr bitzax biyu72
bmaikf bn8a4i boxppn bpeqfc bqykqb brhl5q brtuq5 bth0ay bttmau bvngoi bx5ayq
bz26cq bzocep bzt1no c0sg54 c3iu6r c4js7z c4mdmo c8ply9 c8wf3k ccykyw cd6sad
chticz ck0dqt ckicug clvtc6 cm5mmw cnefzb cntx3g cr3lfo cw50tt cw9rgw cy3lwm
czjuei d4q32q d4zvv3 d6nwwa d7e1oi d9lh5r d9op8k dblk2z dbnfk6 dcomyb dcxzr
devfiv df2l8r dikqxq djlz9 dn85c5 dpt7uk drfcli dudk41 dujh3z dwtk0s dzpnvt
e0t1z1 e2322l e305ft e3bxwy e3mpr4 e3mxd4 e4iz3o e7d6n4 e8zyog ea8463 ea9mk2
eb3vxx eko1p3 ekrjqg eqyc6t ez7wlf f3wrbq f78ij4 f79hgw fayevw fcwcw9 fdk0jr
fh8483 fi25hm fj557c fjfmp4 fljw0p fluutz fnxp8b fny6ja fpa6xy fttnj9 fumhx4
g283o1 g2lcap g44fxk g9iw85 gb4w2m gc2aul gj5v26 gkfhgm goaz3x gvud7m gw9qc1
gxbuf gxdt6n gxivlq gya38x h01j4i h0pgya h4g14m h581cp h65tao h76bwg h7r6ep
h9bspk h9g95v hf5c2w hgn4 hgvim0 hhppje ho10da hqgivp hqu1pe htcmv1 htx678
huimf6 hwaq6k hwkbox hxvh8x i091c0 i4cnp4 i546mz i9aw7i iaifv6 iek4ix ih4f37
iifn45 ija67v ileo1l iljn5z in8uxh in978x iow4ru iqwk5a ir8730 ivwrkk ivyegv
iynseq j0mlrc j35wqs j426f4 j6kosg jcinl4 jclsop je3mn1 jj9k5p jjtccu jkv2m0
jlo3jr jncaym jnfzvl jnv4r jtcu4e jtrej7 jtsy2o jvs5cm k09c3m k1ypze k2fm4s
k31gfz k4dllm k4xknf k8qzhe kc033p kc7wzz kd5ekc khi14r khwvfu kivnin kknnuo
knj76g konqjy kptm4j ktis24 kv2z90 kxoa6k kzuw5z l1s5fi l47j0s l4xdng l7kqbg
l8izg0 lbse55 lc3lx ld3wyy ldsmzg lfziw litrtp lk5h2y lncs19 lqohx5 lts0wf
lwj4u9 lxoox6 m0og6g m4lgrn m5jcr4 m5y0zl m5znkr mbmepf mcsuh3 mefds mesh3x
mfjkdy mhxtt3 miyn2z mj2e2p mjfsop mkdllc mny1nx mp8qtb mt40h7 mt4804 mt4xgl
muw5r9 mvn8bp mw5ahn n1nm88 n2vk1v n3ibqo n4e5z9 n6hbuk n700lg n75qrh n7nqm8
n87nfc natsav nb4frc nbg6i2 nfcaoi nfljfm nfr3l5 nhha9a njf3op njjqua nkmqrn
nog8up npwzuy nqbp2n nwres2 nxmj1a nxvziq nylvol nzek2f o1xd1x o4539d o612ad
obpr66 oc6xq1 of67m2 ofaz1x ofggn7 oha4sh oi776v oiynjz ojeg6l okchph ol2zpd
onjnkd onyivf oo6hq2 oruxsb osp92c otiurq ovs99l ow2dd4 ow2mch oyuzvk ozgpv8
p1mbao p4sl5n p68a0u pariiq pavcox pbhlmq pdfa6d ph0bvb pi348v pjwn8j pkpvrd
pn9s1d prkw1n psxusc puj03f pvb4qh px0qxh pxg9sv pypbac q083bd q3gcgq q5d4qw
q6rqx q7celv q9chph qbenmw qbgt2s qc8s9s qfnglf qghknv qgxj9a qi1gnm qlx2pm
qmad7q qp3s81 qr13gx qr9bnt qtgkr7 qu9bq7 quk9c1 qusyl6 qviu59 r16ju3 r35829
r86vu2 r9ucoi ra21ld rbcvct rd0aen reddm0 reetde rhj3c0 rhmdxo ritze7 rj2a28
rk1xn1 rs4u40 rtgyqw ruwe2e ryg93k ryqn9k rzbhca s1i51o s2vhx0 s4kbdk s6qwig
s73fy2 scj41i sdefae seok01 sgnur shmoc1 shyq6y ske6ul sntmx2 sp3382 sq2nm6
st9yds subbie susqjs sz2a09 t2envg t35y43 t3hkvb t4zndp t6dsyw t72n1f t767fu
t8n0pm t9kdqr tamfmb tbnob3 tdh1f6 tgmlan tjtn87 toikca tp9kdf tqtwhh tr2xpu
ts0haj tvsaaj twbjal twlw3p tx588y txrwan tyl57s u1wi4w u5hlsu u6l9jn u6ta7s
u7vyns u94q96 u9i0ks ucukvz uf0zau uho7se uj2l0a ukn0k ulufbx un5rqw uoet7s
uooq7h upk74l urbe3d usyq3h utv77n uu2rg3 uuni3n uvmmo9 uz603d v0kqyj v17ljg
v4i412 v5ag84 v5qubl v6dd5r v7hv79 v7k5xa v8m51p v9ledk vbntqo ver6nc vhj70f
vikbl vj3xor vj565r vji8vu vk0pvu vkbah9 vklkeh vl8zu5 vlzqzc vmi7p0 vn5kxm
vpiywx vpy7a3 vrlpbr vtatgs vwsxw vyiht8 w01ee8 w06rso w1l9s4 w2ceeq w2t7x5
w89vu4 w8tnk8 wdsvb1 wk90bt wolbtl womv3h wp4aug wrdq4q ws58n5 wujtab wx07h9
wx7rc1 x05zqa x1fnku x1nzf9 x1xmz0 x5xdho x68qpc x6gp7p x7il7x x8ijyc x8x0vp
x94cul xfkq45 xfur5q xhxppt xiepda xihh67 xkthox xmzrcp xnm744 xoxiq0 xq81oi
xq9z1y xrjqo3 xta4m9 xud7mx xwb2lq xxbdi9 y33m1h y3hrqx y58hvu y5kyby y6tvco
y71siv y841mu y9o2is ychhss yci7aj ydf5tp yg7j5v yhbrru yhn7h1 yjnzfh yn87ge
yq761o yrue96 ysn4c2 ytn43z yv8q3s yvi33c yy78ri z0livo z45aj1 z4qbly z4r6hr
z71gto z7qbdq z83ad0 z9ii7s z9xyaz zb0njn zc3ng zcyayy zd6744 ze6d0t zgqkp5
zgyr9p zhexu0 zje7en zjj6n1 zjl0s9 zmx0cp zoniap zpgo8q zqh8is zrgtak zsxbay
zw3t8p zwyv3b
`);

/**
 * Refused anywhere in an invented word, since syllables can join into them.
 * Plain words such as "compass" are never checked against these.
 */
const WITHIN = entries(`
1051mqh 116q1uh 11jflq4 12fzcif 12ysipo 13d1t87 147dkhl 14h9oi0 16h2obh
16tk45c 16yqbm2 173zgav 185ov65 19o6l49 1a0p9d1 1aa0xqj 1aphvlf 1c8m2wt
1ddoja5 1duiwy5 1egnzfr 1esczzy 1f62yaj 1fcbu2d 1frp2cz 1g4wmwe 1gu9e0i
1ich66y 1iodgnt 1jpkpg0 1kkzf58 1kvff8b 1l21g8l 1mb5nmv 1mdh5y7 1nc1svm
1npkzk5 1oe4pq1 1ongl9g 1oqemy5 1oydxjx 1p1uv49 1siwg1k 1t69o93 1tuoqs8
1u7qo52 1uixnp3 1v73x2q 1v7p2w2 1wfnhou 1x6y0cl 2dm5fp 4fk9p2 5kl94a 5pekq6
5wga14 66k1j3 6u4ocd 6ya78n 7w40km 8fmtkf 9epqb5 dn85c5 dzmmij dzx596 e4iz3o
fglcqa fjfmp4 i8r5zd jclsop ku8ddi l0zz4 l47j0s l6htmb lcgksp ly0h5g m4btdm
m93o71 mesh3x mt4804 nfiorj o5pdfr oi776v q9chph s31e38 u74m7v uf6j42 ukn0k
wtbs4i wtd15f xsyw2v ykn8e7 yy78ri z4446r zk9ty6 zw1fnr
`);
const LONGEST_WITHIN = 8;
const SHORTEST_WITHIN = 3;

const listed = (list: ReadonlySet<string>, word: string) =>
  list.has(hashOf(word).toString(36));

const ARTICLES = new Set(["the", "a", "an"]);

/** A name's words in lower case, without articles, accents, or marks. */
function wordsOf(name: string): string[] {
  return name
    .normalize("NFD")
    .toLowerCase()
    .replace(/'s\b/g, "")
    .replace(/[^a-z\s]/g, "")
    .split(/\s+/)
    .filter((word) => word && !ARTICLES.has(word));
}

/** Whether a name is, or has in it, one that must not be given. */
export function isRefusedName(name: string): boolean {
  const words = wordsOf(name);
  return words.some((_, from) =>
    words.slice(from).some((_, count) => {
      const run = words.slice(from, from + count + 1).join("");
      return listed(WHOLE, run) || listed(WHOLE, run.replace(/s$/, ""));
    }),
  );
}

/** Whether an invented word has a refused word anywhere inside it. */
export function holdsRefusedWord(invented: string): boolean {
  const letters = wordsOf(invented).join("");
  for (let from = 0; from < letters.length; from += 1) {
    for (let size = SHORTEST_WITHIN; size <= LONGEST_WITHIN; size += 1) {
      if (from + size > letters.length) break;
      if (listed(WITHIN, letters.slice(from, from + size))) return true;
    }
  }
  return false;
}
