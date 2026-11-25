import torch, json, argparse, math
from pathlib import Path
from torch import nn
COORD=[(6,10),(6,4),(2,10),(2.5,9),(9.5,10),(9,6),(2,3),(3,3),(7.5,1)]
E=[(6,0),(0,5),(5,0),(0,1)]
T=[(2,0),(0,4),(4,5),(5,0),(5,1),(2,6),(3,1),(6,0),(0,1),(6,1),(7,1),(1,8),(8,6),(1,0),(0,3),(3,6),(6,7),(7,0),(1,5),(8,1),(2,1)]
class MRN(nn.Module):
 def __init__(self,n,k):
  super().__init__(); self.input=nn.Linear(n+1,9); self.g=nn.Parameter(torch.zeros(25)); self.hidden=nn.Linear(6,16); self.output=nn.Linear(16,k)
 def forward(self,x):
  h=list(self.input(x).tanh().unbind(1)); m=[torch.zeros_like(h[0]) for _ in range(6)]; g=self.g.sigmoid()
  for i,(o,d) in enumerate(E+T):
   f=h[o]*g[i]; dx=(COORD[d][0]-COORD[o][0])/12; dy=(COORD[d][1]-COORD[o][1])/12; dist=math.hypot(dx,dy)
   h[d]=(h[d]+f*(1 if i<4 else dist)).tanh()
   if i>=4 and d<2:
    for j,v in enumerate((dx,dy,dist)): m[d*3+j]=m[d*3+j]+f*v
  return self.output(self.hidden(torch.stack(m,1)).tanh())
def main():
 p=argparse.ArgumentParser(); p.add_argument('--data',default='roles.json'); p.add_argument('--epochs',type=int,default=400); p.add_argument('--onnx',action='store_true'); a=p.parse_args(); torch.manual_seed(1); torch.set_num_threads(1)
 roles=json.loads(Path(a.data).read_text(encoding='utf8'))['roles']; names=[r['nombre'] for r in roles]; skills=sorted({s for r in roles for s in r['skills']}); n=len(skills); k=len(roles)
 if not 2<=k<=24 or len(set(names))!=k or not 1<=n<=120 or not 10<=a.epochs<=600: raise ValueError('Invalid dimensions')
 X=[]; Y=[]
 for i,r in enumerate(roles):
  b=float(r.get('comportamiento_a',.5)); ss=set(r['skills']); assert 0<=b<=1 and 1<=len(ss)<=25
  for omit in [None]+sorted(ss): X.append([float(s in ss and s!=omit) for s in skills]+[b if omit is None else max(.1,b-.05)]); Y.append(i)
 x=torch.tensor(X); y=torch.tensor(Y); model=MRN(n,k); opt=torch.optim.Adam(model.parameters(),lr=.02)
 for _ in range(a.epochs):
  opt.zero_grad(); loss=nn.functional.cross_entropy(model(x),y)+.001*model.g[4:].sigmoid().mean(); loss.backward(); opt.step()
 model.eval(); pred=model(x).argmax(1); print('Training accuracy:',float((pred==y).float().mean()))
 with open('model.txt','w') as f:
  f.write(f'{n} {k}\n');
  for t in [model.input.weight,model.input.bias,model.g.sigmoid(),model.hidden.weight,model.hidden.bias,model.output.weight,model.output.bias]: f.write(' '.join(str(v) for v in t.detach().flatten().tolist())+'\n')
 Path('metadata.json').write_text(json.dumps({'skills':skills,'roles':names},ensure_ascii=False,indent=2),encoding='utf8'); Path('labels.txt').write_text('\n'.join(skills+names)+'\n',encoding='utf8')
 Path('reference.json').write_text(json.dumps({'x':X,'logits':model(x).detach().tolist()}))
 if a.onnx: torch.onnx.export(model, x[:1], 'minired.onnx',input_names=['features'],output_names=['logits'],opset_version=17,dynamo=False)
if __name__=='__main__': main()
