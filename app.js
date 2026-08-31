const money=value=>new Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP',maximumFractionDigits:0}).format(value)
const safe=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[char]))
const megabytes=value=>`${(value/(1024*1024)).toFixed(2)} MB`
const ORDER_STORAGE_KEY='controloc-orders'
const DATABASE_NAME='controloc-db'
const DATABASE_VERSION=1
const QUOTATION_STORE='quotations'
const MAX_FILE_SIZE=10*1024*1024
const MAX_TOTAL_SIZE=25*1024*1024

const initialOrders=[
  {id:'OC-2026-184',date:'31 jul',project:'APR Antihuala',supplier:'Ferretería Técnica Sur',material:'Tubería PVC 110 mm',quantity:320,amount:12480000,status:'Emitida',decision:null,quotes:3,justification:'',overconsumption:false},
  {id:'OC-2026-183',date:'30 jul',project:'Matapolvo Itata',supplier:'Hormigones Itata',material:'Hormigón H-25',quantity:95,amount:8750000,status:'Pendiente',decision:null,quotes:3,justification:'La compra supera la disponibilidad inicial debido a una modificación de cantidades solicitada en terreno.',overconsumption:true},
  {id:'OC-2026-179',date:'29 jul',project:'Conservación Punilla',supplier:'Transportes Cordillera',material:'Servicio de transporte',quantity:1,amount:4290000,status:'Recibida',decision:null,quotes:3,justification:'',overconsumption:false}
]

function openDatabase(){
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DATABASE_NAME,DATABASE_VERSION)
    request.onupgradeneeded=()=>{
      const database=request.result
      if(!database.objectStoreNames.contains(QUOTATION_STORE)){
        const store=database.createObjectStore(QUOTATION_STORE,{keyPath:'id'})
        store.createIndex('orderId','orderId',{unique:false})
      }
    }
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error||new Error('No fue posible abrir IndexedDB.'))
  })
}

async function runQuotationTransaction(mode,operation){
  const database=await openDatabase()
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction(QUOTATION_STORE,mode)
    const store=transaction.objectStore(QUOTATION_STORE)
    let result
    try{result=operation(store)}catch(error){database.close();reject(error);return}
    transaction.oncomplete=()=>{database.close();resolve(result)}
    transaction.onerror=()=>{database.close();reject(transaction.error||new Error('Error al acceder a las cotizaciones.'))}
    transaction.onabort=()=>{database.close();reject(transaction.error||new Error('La operación de cotizaciones fue cancelada.'))}
  })
}

function saveQuotation(quotation){return runQuotationTransaction('readwrite',store=>store.add(quotation))}

async function getQuotationsByOrder(orderId){
  const database=await openDatabase()
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction(QUOTATION_STORE,'readonly')
    const request=transaction.objectStore(QUOTATION_STORE).index('orderId').getAll(orderId)
    request.onsuccess=()=>resolve(request.result.sort((a,b)=>a.uploadedAt.localeCompare(b.uploadedAt)))
    request.onerror=()=>reject(request.error||new Error('No fue posible recuperar las cotizaciones.'))
    transaction.oncomplete=()=>database.close()
    transaction.onerror=()=>database.close()
  })
}

async function deleteQuotationsByOrder(orderId){
  const database=await openDatabase()
  return new Promise((resolve,reject)=>{
    const transaction=database.transaction(QUOTATION_STORE,'readwrite')
    const index=transaction.objectStore(QUOTATION_STORE).index('orderId')
    const request=index.openCursor(IDBKeyRange.only(orderId))
    request.onsuccess=()=>{const cursor=request.result;if(cursor){cursor.delete();cursor.continue()}}
    request.onerror=()=>reject(request.error||new Error('No fue posible eliminar las cotizaciones.'))
    transaction.oncomplete=()=>{database.close();resolve()}
    transaction.onerror=()=>{database.close();reject(transaction.error||new Error('No fue posible eliminar las cotizaciones.'))}
  })
}

function deleteQuotation(id){return runQuotationTransaction('readwrite',store=>store.delete(id))}
function clearQuotations(){return runQuotationTransaction('readwrite',store=>store.clear())}

const isValidOrder=order=>order&&typeof order==='object'&&typeof order.id==='string'&&typeof order.supplier==='string'&&Number.isFinite(Number(order.amount))&&typeof order.status==='string'
function migrateOrders(source){
  let changed=false
  const migrated=source.map(order=>{
    const copy={...order}
    if(typeof copy.overconsumption!=='boolean'){copy.overconsumption=Boolean(copy.justification);changed=true}
    if(copy.status==='Aprobada'){copy.status='Emitida';copy.decision='Aprobada';changed=true}
    else if(copy.status==='Rechazada'&&copy.decision!=='Rechazada'){copy.decision='Rechazada';changed=true}
    else if(copy.status==='Emitida'&&!copy.decision&&!!(copy.decisionDate||copy.decisionNote)){copy.decision='Aprobada';changed=true}
    else if(copy.status==='Emitida'&&copy.decision!=='Aprobada'){copy.status='Pendiente';copy.decision=null;changed=true}
    if(!Object.hasOwn(copy,'decision')){copy.decision=null;changed=true}
    if(typeof copy.quotationIncomplete!=='boolean'){copy.quotationIncomplete=Number(copy.quotationCount||0)<3;changed=true}
    return copy
  })
  return {migrated,changed}
}

function loadOrders(){
  try{
    const stored=JSON.parse(localStorage.getItem(ORDER_STORAGE_KEY))
    const source=Array.isArray(stored)&&stored.length&&stored.every(isValidOrder)?stored:initialOrders.map(order=>({...order}))
    const result=migrateOrders(source)
    if(result.changed||source!==stored)localStorage.setItem(ORDER_STORAGE_KEY,JSON.stringify(result.migrated))
    return result.migrated
  }catch{
    const result=migrateOrders(initialOrders)
    try{localStorage.setItem(ORDER_STORAGE_KEY,JSON.stringify(result.migrated))}catch{}
    return result.migrated
  }
}

let orders=loadOrders()
let selectedApproval=orders.find(order=>order.status==='Pendiente')?.id||null
let selectedFiles=[]
let attachmentFiles=[]
let attachmentExisting=[]
let attachmentTargetOrderId=null
const reviewedOrders=new Set()
const quotationViewer={orderId:null,files:[],index:0,url:null}

function persist(){
  try{localStorage.setItem(ORDER_STORAGE_KEY,JSON.stringify(orders));return true}
  catch{showToast('No fue posible guardar los cambios en este navegador.',true);return false}
}

const views=document.querySelectorAll('.view')
const navItems=document.querySelectorAll('.nav-item')
const title=document.getElementById('viewTitle')
const viewNames={dashboard:'Panel general',orders:'Órdenes de compra',approvals:'Aprobación de órdenes',reports:'Informes',budget:'Presupuesto',inventory:'Inventario'}
function showView(id){
  views.forEach(view=>view.classList.toggle('active',view.id===id))
  navItems.forEach(item=>item.classList.toggle('active',item.dataset.view===id))
  title.textContent=viewNames[id]
  document.getElementById('sidebar').classList.remove('open')
  window.scrollTo(0,0)
  if(id==='approvals')renderApprovals()
}
navItems.forEach(item=>item.addEventListener('click',()=>showView(item.dataset.view)))
document.querySelectorAll('[data-view-link]').forEach(button=>button.addEventListener('click',()=>showView(button.dataset.viewLink)))
document.getElementById('menuButton').addEventListener('click',()=>document.getElementById('sidebar').classList.toggle('open'))

const statusClass=status=>status==='Pendiente'?'pending':status==='Rechazada'?'danger':status==='Aprobada'||status==='Recibida'?'received':'issued'
function row(order,short=false){return `<tr><td><strong>${safe(order.id)}</strong></td>${short?'':`<td>${safe(order.date)}</td>`}<td>${safe(short?order.supplier:order.project)}</td><td>${safe(short?order.project:order.supplier)}</td>${short?'':`<td>${safe(order.material||'Compra general')}</td>`}<td>${money(order.amount)}</td><td><span class="status ${statusClass(order.status)}">${safe(order.status)}</span></td></tr>`}

function render(){
  const query=document.getElementById('search')?.value.toLowerCase()||''
  const status=document.getElementById('statusFilter')?.value||''
  document.getElementById('ordersTable').innerHTML=orders.filter(order=>(!query||(order.id+' '+order.supplier).toLowerCase().includes(query))&&(!status||order.status===status)).map(order=>row(order)).join('')
  document.getElementById('recentOrders').innerHTML=orders.slice(0,4).map(order=>row(order,true)).join('')
  const total=orders.reduce((sum,order)=>sum+Number(order.amount||0),0)
  const pending=orders.filter(order=>order.status==='Pendiente').length
  document.getElementById('metricOrders').textContent=orders.length
  document.getElementById('orderCount').textContent=orders.length
  document.getElementById('metricAmount').textContent=money(total)
  document.getElementById('metricPending').textContent=pending
  document.getElementById('pendingCount').textContent=pending
  document.getElementById('approvalBadge').textContent=pending
  document.getElementById('approvalBadge').classList.toggle('hidden',pending===0)
  renderApprovals()
}

function declaredQuotationCount(order){return Number(order.quotationCount||0)}
function renderApprovals(){
  const pending=orders.filter(order=>order.status==='Pendiente')
  const approved=orders.filter(order=>order.decision==='Aprobada')
  const rejected=orders.filter(order=>order.decision==='Rechazada')
  document.getElementById('approvalPending').textContent=pending.length
  document.getElementById('approvalApproved').textContent=approved.length
  document.getElementById('approvalRejected').textContent=rejected.length
  if(selectedApproval&&!pending.some(order=>order.id===selectedApproval))selectedApproval=pending[0]?.id||null
  document.getElementById('approvalList').innerHTML=pending.length?pending.map(order=>`<button class="approval-card ${selectedApproval===order.id?'active':''}" data-approval-id="${safe(order.id)}"><span><strong>${safe(order.id)}</strong><small>${safe(order.project)}</small></span><span><b>${money(order.amount)}</b><small>${safe(order.supplier)}</small></span></button>`).join(''):`<div class="empty-list"><strong>Sin órdenes pendientes</strong><span>Las nuevas solicitudes aparecerán aquí.</span></div>`
  document.querySelectorAll('[data-approval-id]').forEach(button=>button.addEventListener('click',()=>{selectedApproval=button.dataset.approvalId;renderApprovals()}))
  const order=pending.find(item=>item.id===selectedApproval)
  const detail=document.getElementById('approvalDetail')
  if(!order){
    delete detail.dataset.orderId
    detail.innerHTML=`<div class="empty-state"><span>✓</span><h2>Todo revisado</h2><p>No existen órdenes pendientes de aprobación.</p></div>`
  }else{
    detail.dataset.orderId=order.id
    const declared=declaredQuotationCount(order)
    const quotationLabel=order.quotationCount?`${order.quotationCount} PDF`:`${declared} declaradas`
    detail.innerHTML=`<div class="approval-head"><div><p class="eyebrow">REVISIÓN DE SOLICITUD</p><h2>${safe(order.id)}</h2></div><span class="status pending">Pendiente</span></div><div class="approval-data"><div><span>Obra</span><strong>${safe(order.project)}</strong></div><div><span>Proveedor</span><strong>${safe(order.supplier)}</strong></div><div><span>Material</span><strong>${safe(order.material||'Compra general')}</strong></div><div><span>Cantidad</span><strong>${safe(order.quantity||'-')} un</strong></div><div><span>Monto</span><strong>${money(order.amount)}</strong></div><div><span>Cotizaciones</span><strong>${safe(quotationLabel)}</strong></div></div><div class="approval-reason"><span>${order.overconsumption?'Advertencia de sobreconsumo':'Control presupuestario'}</span><p>${safe(order.overconsumption?order.justification:'Compra dentro del presupuesto')}</p></div><div class="quotation-review" id="quotationReview"><p>Cargando información de cotizaciones…</p></div><label class="decision-note">Observación de la decisión<textarea id="decisionNote" placeholder="Ingrese un comentario para aprobar o rechazar..."></textarea></label><p class="quotation-pending" id="quotationReviewStatus">Las cotizaciones pueden revisarse antes de decidir.</p><div class="approval-actions"><button class="secondary reject-order" data-decision-id="${safe(order.id)}">Rechazar</button><button class="primary approve-order" data-decision-id="${safe(order.id)}">Aprobar orden</button></div>`
    detail.querySelector('.approve-order').addEventListener('click',()=>decide(order.id,'Aprobada'))
    detail.querySelector('.reject-order').addEventListener('click',()=>decide(order.id,'Rechazada'))
    loadQuotationReview(order.id)
  }
  const history=orders.filter(order=>order.decision==='Aprobada'||order.decision==='Rechazada')
  document.getElementById('decisionHistory').innerHTML=history.length?history.map(order=>`<tr><td><strong>${safe(order.id)}</strong></td><td>${safe(order.supplier)}</td><td>${money(order.amount)}</td><td><span class="status ${statusClass(order.decision)}">${safe(order.decision)}</span></td><td>${safe(order.decisionNote||'Sin observaciones')}</td></tr>`).join(''):`<tr><td colspan="5" class="table-empty">Aún no se han registrado decisiones.</td></tr>`
}

async function loadQuotationReview(orderId){
  const order=orders.find(item=>item.id===orderId)
  if(!order)return
  try{
    const quotations=await getQuotationsByOrder(orderId)
    const detail=document.getElementById('approvalDetail')
    if(detail.dataset.orderId!==orderId)return
    const review=document.getElementById('quotationReview')
    const reviewStatus=document.getElementById('quotationReviewStatus')
    const ids=quotations.map(file=>file.id)
    const incomplete=quotations.length<3
    if(order.quotationCount!==quotations.length||order.quotationIncomplete!==incomplete||JSON.stringify(order.quotationIds||[])!==JSON.stringify(ids)){
      order.quotationCount=quotations.length;order.quotationIds=ids;order.quotationIncomplete=incomplete;persist()
    }
    if(quotations.length){
      const complete=quotations.length>=3
      review.className=`quotation-review ${complete?'complete':'incomplete'}`
      const supportText=complete?`Respaldo completo · ${quotations.length} cotizaciones adjuntas`:`Respaldo incompleto · solo ${quotations.length} de 3 cotizaciones recomendadas`
      review.innerHTML=`<div><h3>Respaldo de cotizaciones</h3><strong>${supportText}</strong></div><ul>${quotations.map(file=>`<li>${safe(file.name)}</li>`).join('')}</ul><div class="quotation-review-actions"><button type="button" class="primary view-quotations">Ver cotizaciones (${quotations.length})</button>${complete?'':'<button type="button" class="secondary attach-missing">Adjuntar más cotizaciones</button>'}</div>`
      review.querySelector('.view-quotations').addEventListener('click',()=>openQuotationViewer(orderId))
      review.querySelector('.attach-missing')?.addEventListener('click',()=>openMissingQuotationModal(orderId))
      const reviewed=reviewedOrders.has(orderId)
      reviewStatus.textContent=reviewed?'Cotizaciones revisadas':'Cotizaciones disponibles para revisión.'
      reviewStatus.className=reviewed?'quotation-reviewed':'quotation-pending'
    }else{
      review.classList.add('unavailable')
      review.innerHTML=`<div><h3>Respaldo de cotizaciones</h3><strong>Sin cotizaciones adjuntas</strong></div><p>La orden puede aprobarse o rechazarse bajo responsabilidad del encargado.</p><button type="button" class="secondary attach-missing">Adjuntar cotizaciones</button>`
      review.querySelector('.attach-missing').addEventListener('click',()=>openMissingQuotationModal(orderId))
      reviewStatus.textContent='Orden sin respaldo de cotizaciones.'
      reviewStatus.className='quotation-pending'
    }
  }catch{
    const detail=document.getElementById('approvalDetail')
    if(detail.dataset.orderId!==orderId)return
    const review=document.getElementById('quotationReview')
    review.classList.add('unavailable')
    review.innerHTML='<strong>Cotizaciones no disponibles</strong><p>No fue posible consultar los PDF almacenados.</p>'
  }
}

async function decide(id,decision){
  const note=document.getElementById('decisionNote').value.trim()
  if(decision==='Rechazada'&&note.length<5){showToast('Ingrese una observación de al menos cinco caracteres antes de rechazar la orden.',true);return}
  const order=orders.find(item=>item.id===id&&item.status==='Pendiente')
  if(!order)return
  if(decision==='Aprobada'){
    try{
      const quotations=await getQuotationsByOrder(id)
      order.quotationCount=quotations.length;order.quotationIds=quotations.map(file=>file.id);order.quotationIncomplete=quotations.length<3
      if(order.quotationIncomplete&&!window.confirm('Esta orden tiene menos de 3 cotizaciones. ¿Desea aprobarla de todas formas?')){persist();renderApprovals();return}
    }catch{showToast('No fue posible verificar las cotizaciones antes de aprobar.',true);return}
  }
  order.status=decision==='Aprobada'?'Emitida':'Rechazada'
  order.decision=decision
  order.decisionNote=note
  order.decisionDate=new Date().toLocaleDateString('es-CL')
  persist()
  selectedApproval=orders.find(item=>item.status==='Pendiente')?.id||null
  render()
  showToast(decision==='Aprobada'?'Orden aprobada y emitida correctamente.':'Orden rechazada con la observación registrada.',decision==='Rechazada')
}

let toastTimer
function showToast(message,error=false){
  const toast=document.getElementById('toast')
  clearTimeout(toastTimer)
  toast.textContent=message
  toast.classList.toggle('error',error)
  toast.classList.remove('hidden')
  toastTimer=setTimeout(()=>toast.classList.add('hidden'),4200)
}

function validateIncomingFiles(incoming,current=[],existing=[]){
  const accepted=[]
  const errors=[]
  const keys=new Set([...existing,...current].map(file=>`${file.name}\u0000${file.size}`))
  let totalSize=[...existing,...current].reduce((sum,file)=>sum+Number(file.size||0),0)
  for(const file of incoming){
    const key=`${file.name}\u0000${file.size}`
    if(file.type!=='application/pdf'||!/\.pdf$/i.test(file.name)){errors.push(`${file.name}: el archivo debe ser PDF.`);continue}
    if(file.size>MAX_FILE_SIZE){errors.push(`${file.name}: supera el máximo de 10 MB.`);continue}
    if(keys.has(key)){errors.push(`${file.name}: archivo repetido.`);continue}
    if(totalSize+file.size>MAX_TOTAL_SIZE){errors.push(`${file.name}: el total supera el máximo de 25 MB.`);continue}
    accepted.push(file);keys.add(key);totalSize+=file.size
  }
  return {accepted,errors}
}

function renderFileSelection(files,list,count,error,removeHandler,totalOffset=0){
  const total=files.length+totalOffset
  count.textContent=total===0?'0 cotizaciones adjuntas · faltan 3 recomendadas':total===1?'1 cotización adjunta · faltan 2 recomendadas':total===2?'2 cotizaciones adjuntas · falta 1 recomendada':`${total} cotizaciones adjuntas · respaldo completo`
  count.classList.toggle('complete',total>=3)
  list.innerHTML=files.map((file,index)=>`<div class="quotation-file"><span class="pdf-icon">PDF</span><span><strong>${safe(file.name)}</strong><small>${megabytes(file.size)}</small></span><button type="button" data-remove-file="${index}" aria-label="Quitar ${safe(file.name)}">×</button></div>`).join('')
  list.querySelectorAll('[data-remove-file]').forEach(button=>button.addEventListener('click',()=>removeHandler(Number(button.dataset.removeFile))))
  if(!error.textContent)error.classList.add('hidden')
}

function showFileErrors(element,errors){
  element.textContent=errors.join(' ')
  element.classList.toggle('hidden',!errors.length)
}

function openFilePicker(input){
  try{
    if(typeof input.showPicker==='function'){input.showPicker();return}
  }catch{}
  try{input.click()}
  catch{showToast('No fue posible abrir el selector. Presione directamente sobre Seleccionar archivos.',true)}
}

function setupDropZone(zone,input,picker,onFiles){
  zone.addEventListener('click',event=>{
    if(event.target===input||picker.contains(event.target))return
    openFilePicker(input)
  })
  zone.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();openFilePicker(input)}})
  input.addEventListener('change',()=>{onFiles([...input.files]);input.value=''})
  ;['dragenter','dragover'].forEach(type=>zone.addEventListener(type,event=>{event.preventDefault();zone.classList.add('dragging')}))
  ;['dragleave','drop'].forEach(type=>zone.addEventListener(type,event=>{event.preventDefault();zone.classList.remove('dragging')}))
  zone.addEventListener('drop',event=>onFiles([...event.dataTransfer.files]))
}

const modal=document.getElementById('orderModal')
const form=document.getElementById('orderForm')
const qty=document.getElementById('quantity')
const price=document.getElementById('unitPrice')
const justification=document.getElementById('justification')
const submit=document.getElementById('submitOrder')
const quotationAlert=document.getElementById('quotationAlert')
const quotationError=document.getElementById('quotationError')
const quotationFileList=document.getElementById('quotationFileList')
const quotationCount=document.getElementById('quotationCount')

function renderNewOrderFiles(){
  renderFileSelection(selectedFiles,quotationFileList,quotationCount,quotationError,index=>{selectedFiles.splice(index,1);showFileErrors(quotationError,[]);renderNewOrderFiles();validate()})
}
function addNewOrderFiles(files){
  const result=validateIncomingFiles(files,selectedFiles)
  selectedFiles.push(...result.accepted)
  showFileErrors(quotationError,result.errors)
  renderNewOrderFiles();validate()
}
setupDropZone(document.getElementById('quotationUpload'),document.getElementById('quotationFiles'),document.getElementById('selectQuotationFiles'),addNewOrderFiles)

function validate(){
  const quantity=Number(qty.value)||0
  const total=quantity*(Number(price.value)||0)
  const excess=quantity>740
  const incomplete=selectedFiles.length<3
  const requiredInvalid=!document.getElementById('supplier').value.trim()||quantity<1||Number(price.value)<1
  document.getElementById('requested').textContent=`${quantity} un`
  document.getElementById('requested').style.color=excess?'var(--red)':''
  document.getElementById('orderTotal').textContent=money(total)
  quotationAlert.classList.toggle('hidden',!incomplete)
  document.getElementById('overconsumption').classList.toggle('hidden',!excess)
  document.getElementById('overText').textContent=`La solicitud supera el saldo disponible en ${Math.max(0,quantity-740)} unidades. Para continuar debe ingresar una justificación.`
  submit.textContent=excess?'Solicitar aprobación':'Registrar orden'
  submit.disabled=requiredInvalid||(excess&&justification.value.trim().length<10)
}

function resetOrderForm(){
  form.reset()
  selectedFiles=[]
  document.getElementById('material').value='Tubería PVC 110 mm'
  showFileErrors(quotationError,[])
  renderNewOrderFiles();validate()
}
function openModal(){modal.classList.remove('hidden');document.getElementById('supplier').focus();validate()}
function closeModal(){modal.classList.add('hidden');resetOrderForm()}
document.querySelectorAll('.open-order').forEach(button=>button.addEventListener('click',openModal))
document.getElementById('closeModal').addEventListener('click',closeModal)
document.getElementById('cancelOrder').addEventListener('click',closeModal)
modal.addEventListener('click',event=>{if(event.target===modal)closeModal()})
;[document.getElementById('supplier'),qty,price,justification].forEach(element=>element.addEventListener('input',validate))

function createQuotationRecord(orderId,file){
  const suffix=globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(16).slice(2)}`
  return {id:`${orderId}-${suffix}`,orderId,name:file.name,type:file.type,size:file.size,uploadedAt:new Date().toISOString(),blob:file}
}

form.addEventListener('submit',async event=>{
  event.preventDefault();validate()
  if(submit.disabled||!form.reportValidity())return
  const quantity=Number(qty.value)
  const excess=quantity>740
  const nextNumber=Math.max(0,...orders.map(order=>Number(order.id.split('-').pop())||0))+1
  const orderId=`OC-2026-${nextNumber}`
  const files=[...selectedFiles]
  const records=files.map(file=>createQuotationRecord(orderId,file))
  submit.disabled=true;submit.textContent='Guardando cotizaciones…'
  const savedIds=[]
  try{
    for(const record of records){await saveQuotation(record);savedIds.push(record.id)}
    const newOrder={id:orderId,date:new Date().toLocaleDateString('es-CL',{day:'2-digit',month:'short'}),project:document.getElementById('project').value,supplier:document.getElementById('supplier').value,material:document.getElementById('material').value,quantity,amount:quantity*Number(price.value),status:'Pendiente',decision:null,quotationCount:records.length,quotationIds:savedIds,quotationIncomplete:records.length<3,justification:justification.value.trim(),overconsumption:excess}
    orders.unshift(newOrder)
    if(!persist()){
      orders=orders.filter(order=>order.id!==orderId)
      await deleteQuotationsByOrder(orderId)
      render();validate();return
    }
    selectedApproval=orderId
    render();modal.classList.add('hidden');resetOrderForm()
    showToast(`Orden registrada y enviada a aprobación con ${records.length} cotizaciones adjuntas.`)
  }catch{
    await Promise.allSettled(savedIds.map(deleteQuotation))
    showToast('No fue posible guardar las cotizaciones. La orden no fue registrada.',true)
    validate()
  }
})

const attachModal=document.getElementById('attachQuotationModal')
const missingError=document.getElementById('missingQuotationError')
const missingList=document.getElementById('missingQuotationFileList')
const missingCount=document.getElementById('missingQuotationCount')
const saveMissingButton=document.getElementById('saveMissingQuotations')

function renderMissingFiles(){
  renderFileSelection(attachmentFiles,missingList,missingCount,missingError,index=>{attachmentFiles.splice(index,1);showFileErrors(missingError,[]);renderMissingFiles()},attachmentExisting.length)
  saveMissingButton.disabled=attachmentFiles.length===0
}
function addMissingFiles(files){
  const result=validateIncomingFiles(files,attachmentFiles,attachmentExisting)
  attachmentFiles.push(...result.accepted)
  showFileErrors(missingError,result.errors)
  renderMissingFiles()
}
setupDropZone(document.getElementById('missingQuotationUpload'),document.getElementById('missingQuotationFiles'),document.getElementById('selectMissingQuotationFiles'),addMissingFiles)

async function openMissingQuotationModal(orderId){
  attachmentTargetOrderId=orderId;attachmentFiles=[];attachmentExisting=[]
  document.getElementById('attachQuotationOrder').textContent=`Orden ${orderId}`
  attachModal.classList.remove('hidden');showFileErrors(missingError,[]);renderMissingFiles()
  try{attachmentExisting=await getQuotationsByOrder(orderId);renderMissingFiles()}
  catch{showFileErrors(missingError,['No fue posible consultar los archivos existentes.'])}
}
function closeMissingQuotationModal(){attachModal.classList.add('hidden');attachmentTargetOrderId=null;attachmentFiles=[];attachmentExisting=[];showFileErrors(missingError,[]);renderMissingFiles()}
document.getElementById('closeAttachQuotation').addEventListener('click',closeMissingQuotationModal)
document.getElementById('cancelAttachQuotation').addEventListener('click',closeMissingQuotationModal)
attachModal.addEventListener('click',event=>{if(event.target===attachModal)closeMissingQuotationModal()})

saveMissingButton.addEventListener('click',async()=>{
  const order=orders.find(item=>item.id===attachmentTargetOrderId)
  if(!order||attachmentFiles.length===0)return
  const records=attachmentFiles.map(file=>createQuotationRecord(order.id,file))
  const savedIds=[]
  const previousCount=order.quotationCount
  const previousIds=order.quotationIds
  const previousIncomplete=order.quotationIncomplete
  saveMissingButton.disabled=true;saveMissingButton.textContent='Guardando…'
  try{
    for(const record of records){await saveQuotation(record);savedIds.push(record.id)}
    const allIds=[...attachmentExisting.map(file=>file.id),...savedIds]
    order.quotationCount=allIds.length;order.quotationIds=allIds;order.quotationIncomplete=allIds.length<3
    if(!persist()){
      order.quotationCount=previousCount;order.quotationIds=previousIds;order.quotationIncomplete=previousIncomplete
      await Promise.allSettled(savedIds.map(deleteQuotation));return
    }
    closeMissingQuotationModal();renderApprovals()
    showToast(`${records.length} ${records.length===1?'cotización incorporada':'cotizaciones incorporadas'} a ${order.id}.`)
  }catch{
    await Promise.allSettled(savedIds.map(deleteQuotation))
    showFileErrors(missingError,['No fue posible guardar las cotizaciones. No se conservaron archivos parciales.'])
  }finally{saveMissingButton.textContent='Guardar cotizaciones';renderMissingFiles()}
})

const quotationModal=document.getElementById('quotationModal')
function revokeQuotationUrl(){if(quotationViewer.url){URL.revokeObjectURL(quotationViewer.url);quotationViewer.url=null}}
function renderQuotationSidebar(){
  const list=document.getElementById('quotationSidebarList')
  list.innerHTML=quotationViewer.files.map((file,index)=>`<button type="button" class="${index===quotationViewer.index?'active':''}" data-quotation-index="${index}" title="${safe(file.name)}">${index+1}. ${safe(file.name)}</button>`).join('')
  list.querySelectorAll('[data-quotation-index]').forEach(button=>button.addEventListener('click',()=>showQuotation(Number(button.dataset.quotationIndex))))
}
function showQuotation(index){
  if(!quotationViewer.files.length)return
  quotationViewer.index=Math.max(0,Math.min(index,quotationViewer.files.length-1))
  revokeQuotationUrl()
  const file=quotationViewer.files[quotationViewer.index]
  quotationViewer.url=URL.createObjectURL(file.blob)
  document.getElementById('activeQuotationName').textContent=file.name
  document.getElementById('activeQuotationPosition').textContent=`Cotización ${quotationViewer.index+1} de ${quotationViewer.files.length}`
  document.getElementById('quotationFrameWrap').innerHTML=`<iframe title="Vista previa de ${safe(file.name)}" src="${safe(quotationViewer.url)}"><p>La vista previa no está disponible. Use Abrir en nueva pestaña o Descargar.</p></iframe>`
  document.getElementById('previousQuotation').disabled=quotationViewer.index===0
  document.getElementById('nextQuotation').disabled=quotationViewer.index===quotationViewer.files.length-1
  renderQuotationSidebar()
}
async function openQuotationViewer(orderId){
  quotationViewer.orderId=orderId;quotationViewer.files=[];quotationViewer.index=0
  document.getElementById('quotationModalTitle').textContent=`Cotizaciones — ${orderId}`
  document.getElementById('activeQuotationName').textContent='Cargando cotizaciones…'
  document.getElementById('activeQuotationPosition').textContent=''
  document.getElementById('quotationSidebarList').innerHTML=''
  document.getElementById('quotationFrameWrap').innerHTML='<p>Cargando cotizaciones…</p>'
  quotationModal.classList.remove('hidden')
  try{
    const files=await getQuotationsByOrder(orderId)
    if(!files.length)throw new Error('Sin archivos')
    quotationViewer.files=files;reviewedOrders.add(orderId);showQuotation(0);renderApprovals()
  }catch{
    document.getElementById('activeQuotationName').textContent='Cotizaciones no disponibles'
    document.getElementById('quotationFrameWrap').innerHTML='<p>No fue posible cargar los PDF. Cierre el visor e incorpore cotizaciones válidas.</p>'
  }
}
function closeQuotationViewer(){revokeQuotationUrl();quotationViewer.orderId=null;quotationViewer.files=[];quotationViewer.index=0;document.getElementById('quotationFrameWrap').innerHTML='';quotationModal.classList.add('hidden')}
document.getElementById('closeQuotationModal').addEventListener('click',closeQuotationViewer)
quotationModal.addEventListener('click',event=>{if(event.target===quotationModal)closeQuotationViewer()})
document.getElementById('previousQuotation').addEventListener('click',()=>showQuotation(quotationViewer.index-1))
document.getElementById('nextQuotation').addEventListener('click',()=>showQuotation(quotationViewer.index+1))
document.getElementById('openQuotationTab').addEventListener('click',()=>{if(quotationViewer.url)window.open(quotationViewer.url,'_blank','noopener')})
document.getElementById('downloadQuotation').addEventListener('click',()=>{
  if(!quotationViewer.url)return
  const link=document.createElement('a');link.href=quotationViewer.url;link.download=quotationViewer.files[quotationViewer.index].name;link.click()
})

document.getElementById('search').addEventListener('input',render)
document.getElementById('statusFilter').addEventListener('change',render)
document.getElementById('resetDemo').addEventListener('click',async()=>{
  if(!window.confirm('¿Restablecer las órdenes demostrativas? Se eliminarán las órdenes, decisiones y cotizaciones PDF guardadas en este navegador.'))return
  try{
    closeQuotationViewer();closeMissingQuotationModal();await clearQuotations()
    orders=migrateOrders(initialOrders).migrated;reviewedOrders.clear();selectedApproval=orders.find(order=>order.status==='Pendiente')?.id||null
    persist();render();showToast('Datos demostrativos y cotizaciones restablecidos correctamente.')
  }catch{showToast('No fue posible vaciar las cotizaciones. Los datos no fueron restablecidos.',true)}
})

window.addEventListener('storage',event=>{
  if(event.key!==ORDER_STORAGE_KEY)return
  try{
    const stored=JSON.parse(event.newValue)
    if(!Array.isArray(stored)||!stored.length||!stored.every(isValidOrder))return
    orders=migrateOrders(stored).migrated
    selectedApproval=orders.some(order=>order.id===selectedApproval&&order.status==='Pendiente')?selectedApproval:orders.find(order=>order.status==='Pendiente')?.id||null
    render()
  }catch{}
})

document.getElementById('exportButton').addEventListener('click',()=>{
  const content=['CONTROL OC - RESUMEN DEMOSTRATIVO','Obra: APR Antihuala','Presupuesto: $1.480 MM','Compras: $814 MM','Partidas en riesgo: 2'].join('\n')
  const blob=new Blob([content],{type:'text/plain'}),link=document.createElement('a')
  link.href=URL.createObjectURL(blob);link.download='resumen-controloc.txt';link.click();URL.revokeObjectURL(link.href)
})

window.addEventListener('beforeunload',revokeQuotationUrl)
renderNewOrderFiles();validate();render()
