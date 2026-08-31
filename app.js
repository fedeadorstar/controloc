const money = value => new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP',maximumFractionDigits:0}).format(value)
const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[char]))
const initialOrders=[
  {id:'OC-2026-184',date:'31 jul',project:'APR Antihuala',supplier:'Ferretería Técnica Sur',material:'Tubería PVC 110 mm',quantity:320,amount:12480000,status:'Emitida',quotes:3,justification:''},
  {id:'OC-2026-183',date:'30 jul',project:'Matapolvo Itata',supplier:'Hormigones Itata',material:'Hormigón H-25',quantity:95,amount:8750000,status:'Pendiente',quotes:3,justification:'La compra supera la disponibilidad inicial debido a una modificación de cantidades solicitada en terreno.'},
  {id:'OC-2026-179',date:'29 jul',project:'Conservación Punilla',supplier:'Transportes Cordillera',material:'Servicio de transporte',quantity:1,amount:4290000,status:'Recibida',quotes:3,justification:''}
]
const isValidOrder=order=>order&&typeof order==='object'&&typeof order.id==='string'&&typeof order.supplier==='string'&&Number.isFinite(Number(order.amount))&&typeof order.status==='string'
function migrateOrders(source){
  let changed=false
  const migrated=source.map(order=>{
    const copy={...order}
    if(typeof copy.overconsumption!=='boolean'){copy.overconsumption=Boolean(copy.justification);changed=true}
    if(copy.status==='Aprobada'){
      copy.status='Emitida';copy.decision='Aprobada';changed=true
    }else if(copy.status==='Rechazada'&&copy.decision!=='Rechazada'){
      copy.decision='Rechazada';changed=true
    }else if(copy.status==='Emitida'&&!copy.decision&&!!(copy.decisionDate||copy.decisionNote)){
      copy.decision='Aprobada';changed=true
    }else if(copy.status==='Emitida'&&copy.decision!=='Aprobada'){
      copy.status='Pendiente';copy.decision=null;changed=true
    }
    if(!Object.hasOwn(copy,'decision')){copy.decision=null;changed=true}
    return copy
  })
  return {migrated,changed}
}
function loadOrders(){
  try{
    const stored=JSON.parse(localStorage.getItem('controloc-orders'))
    const source=Array.isArray(stored)&&stored.length&&stored.every(isValidOrder)?stored:initialOrders.map(order=>({...order}))
    const result=migrateOrders(source)
    if(result.changed||source!==stored)localStorage.setItem('controloc-orders',JSON.stringify(result.migrated))
    return result.migrated
  }catch{
    const result=migrateOrders(initialOrders)
    try{localStorage.setItem('controloc-orders',JSON.stringify(result.migrated))}catch{}
    return result.migrated
  }
}
let orders=loadOrders()
let selectedApproval=orders.find(o=>o.status==='Pendiente')?.id||null
function persist(){try{localStorage.setItem('controloc-orders',JSON.stringify(orders));return true}catch{showToast('No fue posible guardar los cambios en este navegador.',true);return false}}
const views=document.querySelectorAll('.view'),navItems=document.querySelectorAll('.nav-item'),title=document.getElementById('viewTitle')
const viewNames={dashboard:'Panel general',orders:'Órdenes de compra',approvals:'Aprobación de órdenes',reports:'Informes',budget:'Presupuesto',inventory:'Inventario'}
function showView(id){views.forEach(v=>v.classList.toggle('active',v.id===id));navItems.forEach(n=>n.classList.toggle('active',n.dataset.view===id));title.textContent=viewNames[id];document.getElementById('sidebar').classList.remove('open');window.scrollTo(0,0);if(id==='approvals')renderApprovals()}
navItems.forEach(n=>n.addEventListener('click',()=>showView(n.dataset.view)))
document.querySelectorAll('[data-view-link]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.viewLink)))
document.getElementById('menuButton').addEventListener('click',()=>document.getElementById('sidebar').classList.toggle('open'))
const statusClass=s=>s==='Pendiente'?'pending':s==='Rechazada'?'danger':s==='Aprobada'||s==='Recibida'?'received':'issued'
function row(o,short=false){return `<tr><td><strong>${safe(o.id)}</strong></td>${short?'':`<td>${safe(o.date)}</td>`}<td>${safe(short?o.supplier:o.project)}</td><td>${safe(short?o.project:o.supplier)}</td>${short?'':`<td>${safe(o.material||'Compra general')}</td>`}<td>${money(o.amount)}</td><td><span class="status ${statusClass(o.status)}">${safe(o.status)}</span></td></tr>`}
function render(){
  const q=document.getElementById('search')?.value.toLowerCase()||'',s=document.getElementById('statusFilter')?.value||''
  document.getElementById('ordersTable').innerHTML=orders.filter(o=>(!q||(o.id+' '+o.supplier).toLowerCase().includes(q))&&(!s||o.status===s)).map(o=>row(o)).join('')
  document.getElementById('recentOrders').innerHTML=orders.slice(0,4).map(o=>row(o,true)).join('')
  const total=orders.reduce((a,o)=>a+o.amount,0),pending=orders.filter(o=>o.status==='Pendiente').length
  document.getElementById('metricOrders').textContent=orders.length
  document.getElementById('orderCount').textContent=orders.length
  document.getElementById('metricAmount').textContent=money(total)
  document.getElementById('metricPending').textContent=pending
  document.getElementById('pendingCount').textContent=pending
  document.getElementById('approvalBadge').textContent=pending
  document.getElementById('approvalBadge').classList.toggle('hidden',pending===0)
  renderApprovals()
}
function renderApprovals(){
  const pending=orders.filter(o=>o.status==='Pendiente'),approved=orders.filter(o=>o.decision==='Aprobada'),rejected=orders.filter(o=>o.decision==='Rechazada')
  document.getElementById('approvalPending').textContent=pending.length
  document.getElementById('approvalApproved').textContent=approved.length
  document.getElementById('approvalRejected').textContent=rejected.length
  if(selectedApproval&&!pending.some(o=>o.id===selectedApproval))selectedApproval=pending[0]?.id||null
  document.getElementById('approvalList').innerHTML=pending.length?pending.map(o=>`<button class="approval-card ${selectedApproval===o.id?'active':''}" data-approval-id="${safe(o.id)}"><span><strong>${safe(o.id)}</strong><small>${safe(o.project)}</small></span><span><b>${money(o.amount)}</b><small>${safe(o.supplier)}</small></span></button>`).join(''):`<div class="empty-list"><strong>Sin órdenes pendientes</strong><span>Las nuevas solicitudes aparecerán aquí.</span></div>`
  document.querySelectorAll('[data-approval-id]').forEach(button=>button.addEventListener('click',()=>{selectedApproval=button.dataset.approvalId;renderApprovals()}))
  const order=pending.find(o=>o.id===selectedApproval)
  const detail=document.getElementById('approvalDetail')
  if(!order){detail.innerHTML=`<div class="empty-state"><span>✓</span><h2>Todo revisado</h2><p>No existen órdenes pendientes de aprobación.</p></div>`}
  else{detail.innerHTML=`<div class="approval-head"><div><p class="eyebrow">REVISIÓN DE SOLICITUD</p><h2>${safe(order.id)}</h2></div><span class="status pending">Pendiente</span></div><div class="approval-data"><div><span>Obra</span><strong>${safe(order.project)}</strong></div><div><span>Proveedor</span><strong>${safe(order.supplier)}</strong></div><div><span>Material</span><strong>${safe(order.material||'Compra general')}</strong></div><div><span>Cantidad</span><strong>${safe(order.quantity||'-')} un</strong></div><div><span>Monto</span><strong>${money(order.amount)}</strong></div><div><span>Cotizaciones</span><strong>${safe(order.quotes||0)} adjuntas</strong></div></div><div class="approval-reason"><span>${order.overconsumption?'Advertencia de sobreconsumo':'Control presupuestario'}</span><p>${safe(order.overconsumption?order.justification:'Compra dentro del presupuesto')}</p></div><label class="decision-note">Observación de la decisión<textarea id="decisionNote" placeholder="Ingrese un comentario para aprobar o rechazar..."></textarea></label><div class="approval-actions"><button class="secondary reject-order" data-decision-id="${safe(order.id)}">Rechazar</button><button class="primary approve-order" data-decision-id="${safe(order.id)}">Aprobar orden</button></div>`
    detail.querySelector('.approve-order').addEventListener('click',()=>decide(order.id,'Aprobada'))
    detail.querySelector('.reject-order').addEventListener('click',()=>decide(order.id,'Rechazada'))
  }
  const history=orders.filter(o=>o.decision==='Aprobada'||o.decision==='Rechazada')
  document.getElementById('decisionHistory').innerHTML=history.length?history.map(o=>`<tr><td><strong>${safe(o.id)}</strong></td><td>${safe(o.supplier)}</td><td>${money(o.amount)}</td><td><span class="status ${statusClass(o.decision)}">${safe(o.decision)}</span></td><td>${safe(o.decisionNote||'Sin observaciones')}</td></tr>`).join(''):`<tr><td colspan="5" class="table-empty">Aún no se han registrado decisiones.</td></tr>`
}
function decide(id,decision){
  const note=document.getElementById('decisionNote').value.trim()
  if(decision==='Rechazada'&&note.length<5){showToast('Ingrese una observación de al menos cinco caracteres antes de rechazar la orden.',true);return}
  const order=orders.find(o=>o.id===id&&o.status==='Pendiente');if(!order)return
  order.status=decision==='Aprobada'?'Emitida':'Rechazada';order.decision=decision;order.decisionNote=note;order.decisionDate=new Date().toLocaleDateString('es-CL')
  persist();selectedApproval=orders.find(o=>o.status==='Pendiente')?.id||null;render();showToast(decision==='Aprobada'?'Orden aprobada y emitida correctamente.':'Orden rechazada con la observación registrada.',decision==='Rechazada')
}
function showToast(message,error=false){const toast=document.getElementById('toast');toast.textContent=message;toast.classList.toggle('error',error);toast.classList.remove('hidden');setTimeout(()=>toast.classList.add('hidden'),4200)}
document.getElementById('search').addEventListener('input',render)
document.getElementById('statusFilter').addEventListener('change',render)
document.getElementById('resetDemo').addEventListener('click',()=>{
  if(!window.confirm('¿Restablecer las órdenes demostrativas? Se eliminarán las órdenes y decisiones guardadas en este navegador.'))return
  orders=migrateOrders(initialOrders).migrated;selectedApproval=orders.find(order=>order.status==='Pendiente')?.id||null
  persist();render();showToast('Datos demostrativos restablecidos correctamente.')
})
const modal=document.getElementById('orderModal'),form=document.getElementById('orderForm'),qty=document.getElementById('quantity'),price=document.getElementById('unitPrice'),quotes=document.getElementById('quotations'),justification=document.getElementById('justification'),submit=document.getElementById('submitOrder')
function openModal(){modal.classList.remove('hidden');document.getElementById('supplier').focus();validate()}
function closeModal(){modal.classList.add('hidden')}
document.querySelectorAll('.open-order').forEach(b=>b.addEventListener('click',openModal))
document.getElementById('closeModal').addEventListener('click',closeModal)
document.getElementById('cancelOrder').addEventListener('click',closeModal)
modal.addEventListener('click',e=>{if(e.target===modal)closeModal()})
function validate(){
  const quantity=Number(qty.value)||0,total=quantity*(Number(price.value)||0),excess=quantity>740,missing=Number(quotes.value)<3
  document.getElementById('requested').textContent=`${quantity} un`;document.getElementById('requested').style.color=excess?'var(--red)':'';document.getElementById('orderTotal').textContent=money(total)
  document.getElementById('quotationAlert').classList.toggle('hidden',!missing);document.getElementById('overconsumption').classList.toggle('hidden',!excess);document.getElementById('overText').textContent=`La solicitud supera el saldo disponible en ${Math.max(0,quantity-740)} unidades. Para continuar debe ingresar una justificación.`
  submit.textContent=excess?'Solicitar aprobación':'Registrar orden';submit.disabled=missing||(excess&&justification.value.trim().length<10)
}
[qty,price,quotes,justification].forEach(x=>x.addEventListener('input',validate))
form.addEventListener('submit',e=>{
  e.preventDefault();validate();if(submit.disabled)return
  const quantity=Number(qty.value),excess=quantity>740
  const nextNumber=Math.max(0,...orders.map(o=>Number(o.id.split('-').pop())||0))+1
  const newOrder={id:`OC-2026-${nextNumber}`,date:new Date().toLocaleDateString('es-CL',{day:'2-digit',month:'short'}),project:document.getElementById('project').value,supplier:document.getElementById('supplier').value,material:document.getElementById('material').value,quantity,amount:quantity*Number(price.value),status:'Pendiente',decision:null,quotes:Number(quotes.value),justification:justification.value.trim(),overconsumption:excess}
  orders.unshift(newOrder);selectedApproval=newOrder.id;persist();render();closeModal();form.reset();document.getElementById('material').value='Tubería PVC 110 mm';quotes.value='3';showToast('Orden enviada al módulo de aprobación.')
})
window.addEventListener('storage',event=>{
  if(event.key!=='controloc-orders')return
  try{
    const stored=JSON.parse(event.newValue)
    if(!Array.isArray(stored)||!stored.length||!stored.every(isValidOrder))return
    orders=migrateOrders(stored).migrated
    selectedApproval=orders.some(order=>order.id===selectedApproval&&order.status==='Pendiente')?selectedApproval:orders.find(order=>order.status==='Pendiente')?.id||null
    render()
  }catch{}
})
document.getElementById('exportButton').addEventListener('click',()=>{const content=['CONTROL OC - RESUMEN DEMOSTRATIVO','Obra: APR Antihuala','Presupuesto: $1.480 MM','Compras: $814 MM','Partidas en riesgo: 2'].join('\n');const blob=new Blob([content],{type:'text/plain'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='resumen-controloc.txt';a.click();URL.revokeObjectURL(a.href)})
render()
