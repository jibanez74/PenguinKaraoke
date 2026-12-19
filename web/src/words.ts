export type Lang = "en" | "es" | "pt";
export type WordLang = Lang | "me";
export type Points = 1 | 2 | 3;

export const LANG_NAME: Record<WordLang, string> = {
  en: "English",
  es: "Español",
  pt: "Português",
  me: "Your words",
};

/** BCP 47 tags so screen readers pronounce each word in its own language. */
export const LANG_TAG: Record<WordLang, string | undefined> = { en: "en", es: "es", pt: "pt-BR", me: undefined };

/** How often each value comes up when all three are available. */
export const TIER_WEIGHT: Record<Points, number> = { 1: 50, 2: 35, 3: 15 };

const list = (s: string) => s.split(",").map((w) => w.trim()).filter(Boolean);

// 1 = in countless songs, 2 = a few songs come to mind with some thought, 3 = few songs use it.
export const DECKS: Record<Lang, Record<Points, string[]>> = {
  en: {
    1: list(
      "love,heart,night,baby,fire,dance,rain,sun,moon,money,dream,sky,tonight,forever,crazy,kiss,party,star,home,time,world,eyes,light,girl,boy,friend,lonely,beautiful,goodbye,hello,sorry,remember,free,young,heaven,angel,cry,smile,hold,run,fly,blue,summer,sweet,alone,together,feeling,happy,music,song,sing,lover,wild,road,hands,breathe,shine,burn,fall,lie,truth",
    ),
    2: list(
      "ocean,gold,river,train,phone,car,island,freedom,coffee,whiskey,Tuesday,California,radio,guitar,rose,diamond,window,mirror,yesterday,tomorrow,morning,midnight,highway,city,street,thunder,storm,snow,winter,king,queen,mama,daddy,stranger,ghost,devil,bird,horse,butterfly,cherry,sugar,honey,wine,dollar,church,mountain,beach,boat,paradise,magic,hero,secret,shadow,wings,bridge,letter,smoke,birthday,Sunday,Friday,rainbow,crown,fool,red,yellow,purple,million,doctor,school,dog,cat,ice,wave,rock",
    ),
    3: list(
      "dinosaur,calculator,parachute,refrigerator,volcano,umbrella,pineapple,astronaut,elevator,bicycle,pizza,tornado,library,spaghetti,kangaroo,homework,vitamin,sandwich,octopus,cactus,scissors,alligator,penguin,microwave,broccoli,helicopter,toothbrush,accountant,Wednesday,February,Mississippi,Tokyo,submarine,lemonade,cucumber,giraffe,dentist,tuxedo,popcorn,banana,robot,pajamas,lighthouse,motorcycle,avocado",
    ),
  },
  es: {
    1: list(
      "amor,corazón,noche,luna,sol,bailar,fuego,cielo,vida,beso,tiempo,mujer,ojos,boca,sueño,loco,fiesta,canción,siempre,nunca,quiero,mundo,alma,piel,dolor,adiós,bonita,mañana,mar,cariño,triste,llorar,cantar,solo,juntos,luz,vuelve,olvidar,recuerdo,feliz",
    ),
    2: list(
      "playa,lágrimas,calle,ciudad,guitarra,flor,rosa,lluvia,viento,dinero,isla,caballo,camino,estrella,verano,rey,reina,ángel,diablo,café,ron,tequila,perro,casa,niña,mamá,papá,libre,morena,salsa,tambor,río,montaña,primavera,rojo,azul,negro,oro,teléfono,carro,radio,cama,mentira,verdad,soñar,volar,paloma,veneno,botella,bandera,pueblo,tierra,campo,perdón,locura,despacio,caliente,frío,amigo,enamorado,celos,hielo,ventana,puerta,domingo,sábado,coco,cumbia,bachata",
    ),
    3: list(
      "dinosaurio,calculadora,paracaídas,nevera,volcán,paraguas,piña,astronauta,ascensor,bicicleta,pizza,tornado,biblioteca,espagueti,canguro,tarea,sándwich,pulpo,cactus,tijeras,cocodrilo,pingüino,microondas,brócoli,helicóptero,dentista,miércoles,febrero,submarino,limonada,jirafa,aguacate,abogado,semáforo,cucaracha,elefante,refrigerador,cohete,plátano,faro",
    ),
  },
  pt: {
    1: list(
      "amor,coração,saudade,noite,lua,sol,mar,beijo,menina,céu,estrela,vida,sonho,tempo,olhar,mulher,paixão,felicidade,alegria,festa,mundo,boca,olhos,dia,sempre,nunca,adeus,quero,bonita,meu bem,carinho,cantar,chorar,sozinho,tristeza",
    ),
    2: list(
      "praia,samba,carnaval,dançar,morena,chuva,rio,flor,cidade,violão,verão,garota,Bahia,janeiro,mãe,pai,casa,caminho,vento,fogo,terra,liberdade,dinheiro,carro,cerveja,café,cachaça,lágrima,sorriso,mão,amanhã,volta,preto,branco,azul,amarelo,verde,ouro,rei,rainha,anjo,gato,cachorro,passarinho,borboleta,coqueiro,balanço,canção,barco,onda,areia,sertão,forró,pandeiro,tambor,luar,madrugada,domingo,sábado,beleza,mentira,verdade,ciúme,abraço,Brasil,pele,leão,doce,mel,frio,calor,trem,estrada,lembrança",
    ),
    3: list(
      "dinossauro,calculadora,paraquedas,geladeira,vulcão,guarda-chuva,abacaxi,astronauta,elevador,bicicleta,pizza,tornado,biblioteca,espaguete,canguru,sanduíche,polvo,cacto,tesoura,jacaré,pinguim,micro-ondas,brócolis,helicóptero,dentista,quarta-feira,fevereiro,submarino,limonada,girafa,abacate,advogado,semáforo,elefante,foguete,banana,farol,robô",
    ),
  },
};
