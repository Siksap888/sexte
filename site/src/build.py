head=open('head.html').read(); body=open('body.html').read(); pages=open('pages.html').read()
main=open('main.js').read()+'\n'+open('fx.js').read(); stage=open('stage.js').read()+'\n'+open('lanes.js').read().replace('import * as THREE from "three";','')
app=open('app.js').read().replace('__CONTRACTS__', open('contracts.json').read())
html=head+body+pages+'\n<script>\n'+main+'\n</script>\n<script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js","three/addons/":"https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"}}</script>\n<script type="module">\n'+stage+'\n</script>\n<script type="module">\n'+app+'\n</script>\n</body>\n</html>\n'
open('index.html','w').write(html); print(len(html))
