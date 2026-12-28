window.ponderStorage=PonderSourceModules.connectApp(PonderSourceModules.Recipes,{
 RemoteStorage,Widget,nativeSolid:'unless-copied',widgetOptions:{leaveOpen:false,skipInitial:false},apiKeys:{
 googledrive:'682507954614-erhifm4fj4dt7ft6duto0smcp54fmi6i.apps.googleusercontent.com',
 dropbox:'gaezgoax9khjilj',
 onedrive:'580dcb92-f05e-4ec9-ac33-48f005b8bd01'
 }});
// The storage options show at first, and make room as soon as someone starts using the app.
(({rs,widget},open)=>{
 rs.on('ready',()=>rs.connected||widget.showChooseOrSignIn());
 // The click that opens the widget is also a click outside of it, which would close it again.
 window.ponderStorage.open=()=>setTimeout(open);
})(window.ponderStorage,window.ponderStorage.open);
