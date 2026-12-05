from datetime import timedelta
from math import ceil
from django.db import transaction
from django.db.models import F,Sum
from django.utils import timezone
from .models import Appointment,ScheduleSlot,Product,OpticalOrder,OrderItem,Payment,Sale,StockMovement,AuditLog,RuleConfig,Recommendation,AppointmentEvent

class WorkflowError(ValueError):pass

def audit(user,action,obj):
    AuditLog.objects.create(actor=user,action=action,record_type=obj.__class__.__name__,record_id=str(obj.pk))

@transaction.atomic
def book(user,customer,starts_at,purpose):
    slot=ScheduleSlot.objects.select_for_update().get(starts_at=starts_at)
    if slot.reserved>=slot.capacity or starts_at<=timezone.now():raise WorkflowError('Slot unavailable')
    slot.reserved=F('reserved')+1;slot.save(update_fields=['reserved'])
    a=Appointment.objects.create(customer=customer,slot=slot,purpose=purpose)
    AppointmentEvent.objects.create(appointment=a,actor=user,action='created',new_status=a.status,new_slot=starts_at)
    audit(user,'appointment_created',a)
    return a

@transaction.atomic
def change_appointment(user,pk,status=None,new_slot=None):
    a=Appointment.objects.select_for_update().select_related('slot').get(pk=pk)
    transitions={'requested':{'confirmed','canceled'},'confirmed':{'in_progress','canceled','no_show'},'in_progress':{'completed'}}
    if new_slot is not None:
        if a.status not in ('requested','confirmed') or a.slot.starts_at<=timezone.now():raise WorkflowError('Cannot reschedule')
        # Lock in primary-key order to avoid deadlock on concurrent slot transfers.
        slots={x.pk:x for x in ScheduleSlot.objects.select_for_update().filter(pk__in=[a.slot_id,new_slot]) .order_by('pk')}
        old=slots[a.slot_id];target=slots[new_slot]
        if old.pk==target.pk or target.starts_at<=timezone.now() or target.reserved>=target.capacity:raise WorkflowError('Slot unavailable')
        old.reserved=F('reserved')-1;old.save(update_fields=['reserved'])
        target.reserved=F('reserved')+1;target.save(update_fields=['reserved'])
        a.slot=target;a.save(update_fields=['slot']);AppointmentEvent.objects.create(appointment=a,actor=user,action='rescheduled',old_status=a.status,new_status=a.status,old_slot=old.starts_at,new_slot=target.starts_at);audit(user,'appointment_rescheduled',a)
    else:
        if status not in transitions.get(a.status,set()):raise WorkflowError('Invalid appointment transition')
        if status in ('canceled','no_show'):
            if a.opticalorder_set.filter(status__in=['pending_release','released']).exists():raise WorkflowError('Resolve linked order first')
            ScheduleSlot.objects.select_for_update().get(pk=a.slot_id)
            ScheduleSlot.objects.filter(pk=a.slot_id).update(reserved=F('reserved')-1)
        old_status=a.status;a.status=status;a.save(update_fields=['status']);AppointmentEvent.objects.create(appointment=a,actor=user,action='status',old_status=old_status,new_status=status,old_slot=a.slot.starts_at,new_slot=a.slot.starts_at);audit(user,'appointment_'+status,a)
    return a

@transaction.atomic
def create_order(user,customer,appointment,prescription,lines):
    if not lines or len(lines)>10 or len({int(x['product_id']) for x in lines})!=len(lines):raise WorkflowError('Use 1–10 distinct products')
    if appointment and (appointment.customer_id!=customer.id or appointment.status not in ('in_progress','completed')):raise WorkflowError('Invalid visit')
    if prescription and (not appointment or prescription.appointment_id!=appointment.pk or prescription.customer_id!=customer.pk):raise WorkflowError('Invalid prescription')
    ids=sorted(int(x['product_id']) for x in lines)
    products={p.pk:p for p in Product.objects.select_for_update().filter(pk__in=ids).order_by('pk')}
    if len(products)!=len(ids):raise WorkflowError('Product missing')
    total=0
    for item in lines:
        p=products[int(item['product_id'])];q=int(item['quantity'])
        if q<1 or q>50 or p.available<q:raise WorkflowError('Insufficient stock or invalid quantity')
        if p.requires_prescription and not prescription:raise WorkflowError('Prescription required')
        total+=p.price*q
    order=OpticalOrder.objects.create(customer=customer,appointment=appointment,prescription=prescription,total=total)
    for item in lines:
        p=products[int(item['product_id'])];q=int(item['quantity'])
        OrderItem.objects.create(order=order,product=p,quantity=q,unit_price=p.price)
        Product.objects.filter(pk=p.pk).update(reserved=F('reserved')+q)
        StockMovement.objects.create(product=p,order=order,kind='reserved',quantity=q)
    audit(user,'order_created',order)
    return order

@transaction.atomic
def pay(user,pk,amount,method):
    order=OpticalOrder.objects.select_for_update().get(pk=pk)
    if order.status not in ('pending_release','released') or amount<=0 or amount>order.total-order.paid or method not in ('cash','gcash','bank','other'):raise WorkflowError('Invalid payment')
    Payment.objects.create(order=order,amount=amount,method=method)
    order.paid=F('paid')+amount;order.save(update_fields=['paid'])
    audit(user,'payment_recorded',order)

@transaction.atomic
def transition_order(user,pk,status,reason=''):
    o=OpticalOrder.objects.select_for_update().get(pk=pk)
    if (o.status,status) not in {('pending_release','released'),('pending_release','canceled'),('released','returned'),('released','returned_unstocked')}:raise WorkflowError('Invalid order transition')
    if status.startswith('returned') and not reason.strip():raise WorkflowError('Authorized return reason required')
    items=list(o.items.select_related('product').order_by('product_id'))
    products={p.pk:p for p in Product.objects.select_for_update().filter(pk__in=[i.product_id for i in items]).order_by('pk')}
    if not items or status=='released' and o.paid!=o.total:raise WorkflowError('Order must be fully paid')
    for i in items:
        p=products[i.product_id]
        if status=='released':
            if p.on_hand<i.quantity or p.reserved<i.quantity:raise WorkflowError('Stock inconsistency')
            Product.objects.filter(pk=p.pk).update(on_hand=F('on_hand')-i.quantity,reserved=F('reserved')-i.quantity)
            kind,quantity='released',-i.quantity
        elif status=='canceled':
            if p.reserved<i.quantity:raise WorkflowError('Stock inconsistency')
            Product.objects.filter(pk=p.pk).update(reserved=F('reserved')-i.quantity)
            kind,quantity='reservation_reversed',-i.quantity
        elif status=='returned':
            Product.objects.filter(pk=p.pk).update(on_hand=F('on_hand')+i.quantity)
            kind,quantity='saleable_return',i.quantity
        else:kind,quantity='unsaleable_return',0
        StockMovement.objects.create(product=p,order=o,kind=kind,quantity=quantity,note=reason[:160])
        if i.reservation_active:i.reservation_active=False;i.save(update_fields=['reservation_active'])
    o.status=status
    if status=='released':o.released_at=timezone.now();Sale.objects.create(order=o,total=o.total)
    o.save(update_fields=['status','released_at'] if status=='released' else ['status'])
    audit(user,'order_'+status,o)
    return o

@transaction.atomic
def adjust_stock(user,pk,quantity,kind,note):
    p=Product.objects.select_for_update().get(pk=pk)
    if kind not in ('receipt','adjustment') or not note or not quantity or kind=='receipt' and quantity<1 or p.on_hand+quantity<p.reserved:raise WorkflowError('Invalid stock movement')
    Product.objects.filter(pk=pk).update(on_hand=F('on_hand')+quantity)
    StockMovement.objects.create(product=p,kind=kind,quantity=quantity,note=note)
    audit(user,'stock_'+kind,p)


def evaluate(p,units,config,today):
    s=p.available
    days=min(30,(today-p.history_start).days+1) if p.history_start else 0
    data={'sku':p.sku,'available':s,'sales_units':units,'days':days,'lead_days':p.lead_days,'safety_stock':p.safety_stock,'target_days':p.target_days,'stockout_days':p.stockout_days}
    if days<config.min_history_days or p.stockout_days or s<0 or not p.target_days or not p.history_start:
        return 'review_required','unknown',None,'Insufficient verified history or stock parameters',data
    velocity=units/days
    movement='zero' if units==0 else 'fast' if velocity>=config.fast_velocity/100 else 'slow' if velocity<=config.slow_velocity/100 else 'normal'
    data['velocity']=velocity
    if units==0:return 'review_demand',movement,None,'No observed sales; review demand',data
    cover=s/velocity;reorder=ceil(velocity*p.lead_days+p.safety_stock);target=ceil(velocity*(p.lead_days+p.target_days)+p.safety_stock)
    data.update(coverage=cover,reorder_point=reorder,target_stock=target)
    if s==0 or cover<=p.lead_days:return 'high',movement,max(0,target-s),'Stock coverage within supplier lead time',data
    if s<=reorder:return 'medium',movement,max(0,target-s),'At reorder point',data
    if movement=='slow':return 'review_excess',movement,None,'Slow movement above reorder point',data
    return 'monitor',movement,0,'Above reorder point',data

@transaction.atomic
def generate_recommendations(user):
    config=RuleConfig.objects.order_by('-version').first()
    if not config:raise WorkflowError('Owner must approve rule configuration')
    now=timezone.now();start=now-timedelta(days=30)
    totals=OrderItem.objects.filter(order__sale__posted_at__gte=start,order__status='released').values('product_id').annotate(units=Sum('quantity'))
    units={x['product_id']:x['units'] for x in totals}
    rows=[]
    for p in Product.objects.all():
        priority,movement,quantity,reason,inputs=evaluate(p,units.get(p.pk,0),config,timezone.localdate())
        rows.append(Recommendation(product=p,rule_version=config.version,inputs=inputs,priority=priority,movement=movement,suggested_quantity=quantity,reason=reason))
    Recommendation.objects.bulk_create(rows)
    audit(user,'recommendations_generated',config)
    return rows
