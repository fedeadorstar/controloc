const money = value => new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP',maximumFractionDigits:0}).format(value)
let orders=[
  {id:'OC-2026-184',date:'31 jul',project:'APR Antihuala',supplier:'Ferretería Técnica Sur',amount:12480000,status:'Emitida'},
  {id:'OC-2026-183',date:'30 jul',project:'Matapolvo Itata',supplier:'Hormigones Itata',amount:8750000,status:'Pendiente'},
  {id:'OC-2026-179',date:'29 jul',project:'Conservación Punilla',supplier:'Transportes Cordillera',amount:4290000,status:'Recibida'}
]
const views=document.querySelectorAll('.view'),navItems=document.querySelectorAll('.nav-item'),title=document.getElementById('viewTitle')
const viewNames={dashboard:'Panel general',orders:'Órdenes de compra',reports:'Informes',budget:'Presupuesto',inventory:'Inventario'}
function showView(id){views.forEach(v=>v.classList.toggle('active',v.id===id));navItems.forEach(n=>n.classList.toggle('active',n.dataset.view===id));title.textContent=viewNames[id];document.getElementById('sidebar').classList.remove('open');window.scrollTo(0,0)}
navItems.forEach(n=>n.addEventListener('click',()=>showView(n.dataset.view)))
document.querySelectorAll('[data-view-link]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.viewLink)))
document.getElementById('menuButton').addEventListener('click',()=>document.getElementById('sidebar').classList.toggle('open'))
const statusClass=s=>s==='Pendiente'?'pending':s==='Recibida'?'received':'issued'
function row(o,short=false){return `<tr><td><strong>${o.id}</strong></td>${short?'':`<td>${o.date}</td>`}<td>${short?o.supplier:o.project}</td><td>${short?o.project:o.supplier}</td><td>${money(o.amount)}</td><td><span class="status ${statusClass(o.status)}">${o.status}</span></td></tr>`}
function render(){
  const q=document.getElementById('search')?.value.toLowerCase()||'',s=document.getElementById('statusFilter')?.value||''
  document.getElementById('ordersTable').innerHTML=orders.filter(o=>(!q||(o.id+' '+o.supplier).toLowerCase().includes(q))&&(!s||o.status===s)).map(o=>row(o)).join('')
  document.getElementById('recentOrders').innerHTML=orders.slice(0,4).map(o=>row(o,true)).join('')
  const total=orders.reduce((a,o)=>a+o.amount,0),pending=orders.filter(o=>o.status==='Pendiente').length
  document.getElementById('metricOrders').textContent=orders.length;document.getElementById('orderCount').textContent=orders.length;document.getElementById('metricAmount').textContent=money(total);document.getElementById('metricPending').textContent=pending;document.getElementById('pendingCount').textContent=pending
}
document.getElementById('search').addEventListener('input',render);document.getElementById('statusFilter').addEventListener('change',render)
const modal=document.getElementById('orderModal'),form=document.getElementById('orderForm'),qty=document.getElementById('quantity'),price=document.getElementById('unitPrice'),quotes=document.getElementById('quotations'),justification=document.getElementById('justification'),submit=document.getElementById('submitOrder')
function openModal(){modal.classList.remove('hidden');document.getElementById('supplier').focus();validate()}
function closeModal(){modal.classList.add('hidden')}
document.querySelectorAll('.open-order').forEach(b=>b.addEventListener('click',openModal));document.getElementById('closeModal').addEventListener('click',closeModal);document.getElementById('cancelOrder').addEventListener('click',closeModal);modal.addEventListener('click',e=>{if(e.target===modal)closeModal()})
function validate(){
  const quantity=Number(qty.value)||0,total=quantity*(Number(price.value)||0),excess=quantity>740,missing=Number(quotes.value)<3
  document.getElementById('requested').textContent=`${quantity} un`;document.getElementById('requested').style.color=excess?'var(--red)':'';document.getElementById('orderTotal').textContent=money(total)
  document.getElementById('quotationAlert').classList.toggle('hidden',!missing);document.getElementById('overconsumption').classList.toggle('hidden',!excess);document.getElementById('overText').textContent=`La solicitud supera el saldo disponible en ${Math.max(0,quantity-740)} unidades. Para continuar debe ingresar una justificación.`
  submit.textContent=excess?'Solicitar aprobación':'Registrar orden';submit.disabled=missing||(excess&&justification.value.trim().length<10)
}
[qty,price,quotes,justification].forEach(x=>x.addEventListener('input',validate))
form.addEventListener('submit',e=>{e.preventDefault();validate();if(submit.disabled)return;const quantity=Number(qty.value),excess=quantity>740;orders.unshift({id:`OC-2026-${185+orders.length-3}`,date:'31 ago',project:document.getElementById('project').value,supplier:document.getElementById('supplier').value,amount:quantity*Number(price.value),status:excess?'Pendiente':'Emitida'});render();closeModal();form.reset();document.getElementById('material').value='Tubería PVC 110 mm';quotes.value='3';const toast=document.getElementById('toast');toast.textContent=excess?'Orden enviada a aprobación especial por sobreconsumo.':'Orden registrada y vinculada al presupuesto.';toast.classList.remove('hidden');setTimeout(()=>toast.classList.add('hidden'),4200)})
document.getElementById('exportButton').addEventListener('click',()=>{const content=['CONTROL OC - RESUMEN DEMOSTRATIVO','Obra: APR Antihuala','Presupuesto: $1.480 MM','Compras: $814 MM','Partidas en riesgo: 2'].join('\n');const blob=new Blob([content],{type:'text/plain'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='resumen-controloc.txt';a.click();URL.revokeObjectURL(a.href)})
render()
