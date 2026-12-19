export type Lang = "en" | "es" | "pt";
export type WordLang = Lang | "me";

export const LANG_NAME: Record<WordLang, string> = {
  en: "English",
  es: "Español",
  pt: "Português",
  me: "Your words",
};

const list = (s: string) => s.split(",").map((w) => w.trim()).filter(Boolean);

export const DECKS: Record<Lang, string[]> = {
  en: list(
    "love,heart,night,rain,fire,dance,baby,home,sun,moon,money,dream,sky,road,tonight,forever,crazy,kiss,party,star,ocean,summer,blue,gold,river,train,phone,car,angel,heaven,world,time,eyes,hands,light,island,freedom,coffee,whiskey,Tuesday,California,radio,guitar,rose,diamond,window,mirror,fly,run,hold,cry,smile,lonely,beautiful,yesterday,tomorrow,morning,midnight,highway,city,street,rock,thunder,storm,snow,winter,goodbye,hello,sorry,remember,wild,free,young,king,queen,boy,girl,mama,daddy,friend,lover,stranger,ghost,devil,bird,horse,dog,cat,butterfly,cherry,sugar,honey,wine,dollar,church,school,doctor,mountain,beach,boat,wave,paradise,magic,hero,secret,lie,truth,shine,burn,fall,breathe,red,yellow,purple,feeling,happy,alone,together,shadow,wings,bridge,letter,smoke,ice,sweet,bad,million,birthday,Sunday,Friday,rainbow,crown,fool,believe,ride,walk,sing,music,song",
  ),
  es: list(
    "amor,corazón,noche,luna,sol,bailar,fuego,cielo,mar,playa,vida,beso,lágrimas,tiempo,mujer,ojos,boca,calle,ciudad,sueño,loco,fiesta,guitarra,canción,flor,rosa,lluvia,viento,mañana,siempre,nunca,dinero,isla,caballo,camino,estrella,verano,rey,reina,ángel,diablo,café,ron,tequila,perro,casa,niña,mamá,papá,mundo,libre,alma,piel,dolor,olvidar,recuerdo,adiós,vuelve,morena,bonita,salsa,tambor,río,montaña,primavera,rojo,azul,negro,oro,teléfono,carro,radio,cama,quiero,mentira,verdad,cariño,triste,feliz,llorar,cantar,soñar,volar,paloma,veneno,botella,bandera,pueblo,tierra,coco,campo,cumbia,bachata,perdón,locura,despacio,caliente,frío,amigo,enamorado,celos,hielo,luz,ventana,puerta,domingo,sábado,juntos,solo",
  ),
  pt: list(
    "amor,coração,saudade,noite,lua,sol,mar,praia,samba,carnaval,beijo,dançar,menina,morena,chuva,céu,estrela,rio,flor,cidade,vida,sonho,tempo,olhar,mulher,paixão,felicidade,tristeza,alegria,festa,violão,verão,garota,Bahia,janeiro,mãe,pai,casa,caminho,vento,fogo,terra,mundo,liberdade,dinheiro,carro,cerveja,café,cachaça,lágrima,sorriso,boca,olhos,mão,dia,amanhã,sempre,nunca,adeus,volta,preto,branco,azul,amarelo,verde,ouro,rei,rainha,anjo,gato,cachorro,passarinho,borboleta,coqueiro,balanço,canção,cantar,chorar,sozinho,barco,onda,areia,sertão,forró,pandeiro,tambor,luar,madrugada,domingo,sábado,quero,beleza,bonita,meu bem,mentira,verdade,ciúme,abraço,Brasil,carinho,pele,leão,doce,mel,frio,calor,trem,estrada,lembrança",
  ),
};
