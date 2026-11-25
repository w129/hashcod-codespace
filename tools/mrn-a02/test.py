import json,subprocess,os
r=json.load(open('reference.json')); exe='neural.exe' if os.name=='nt' else './neural'
for x,y in zip(r['x'],r['logits']):
 z=list(map(float,subprocess.check_output([exe,'model.txt'],input=' '.join(map(str,x)),text=True).split())); assert len(z)==len(y) and max(abs(a-b) for a,b in zip(z,y))<1e-5
print('PASS: Python/C parity on',len(r['x']),'examples')
