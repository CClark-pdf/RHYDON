import json
from datetime import datetime,timedelta
from decimal import Decimal
from django.contrib.auth import authenticate,login,logout
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.db import IntegrityError,transaction
from django.core.exceptions import ValidationError
from django.db.models import Sum
from django.http import JsonResponse,HttpResponseNotAllowed
from django.shortcuts import render,redirect
from django.utils import timezone
from django.utils.dateparse import parse_datetime,parse_date
from django.views.decorators.http import require_http_methods
from .models import Profile,Customer,ScheduleSlot,Appointment,Prescription,Product,OpticalOrder,OrderItem,Payment,Sale,StockMovement,RuleConfig,Recommendation,AuditLog
from . import services

def role(request):
    if not request.user.is_authenticated:return 'guest'
    return Profile.objects.filter(user=request.user).values_list('role',flat=True).first() or 'customer'
def gate(request,*allowed):
    if role(request) not in allowed:return JsonResponse({'error':'Access denied'},status=403)
def payload(request):
    try:return json.loads(request.body or b'{}')
    except (ValueError,UnicodeDecodeError):raise services.WorkflowError('Invalid JSON')
def respond(fn):
    try:return fn()
    except (ValueError,KeyError,TypeError,IntegrityError,Customer.DoesNotExist,Appointment.DoesNotExist,Product.DoesNotExist,OpticalOrder.DoesNotExist,ScheduleSlot.DoesNotExist,Prescription.DoesNotExist) as exc:
        return JsonResponse({'error':str(exc)[:160]},status=409)
def log(request,action,obj):services.audit(request.user,action,obj)
def home(request):return render(request,'clinic/home.html',{'role':role(request)})
@require_http_methods(['GET','POST'])
def customer_login(request):return sign_in(request,'customer')
@require_http_methods(['GET','POST'])
def team_login(request):return sign_in(request,'team')
def sign_in(request,kind):
    if request.method=='GET':return render(request,'clinic/login.html',{'kind':kind})
    user=authenticate(request,username=request.POST.get('username',''),password=request.POST.get('password',''))
    if not user or (role_for(user)=='customer')!=(kind=='customer'):return render(request,'clinic/login.html',{'kind':kind,'error':'Invalid credentials or portal'},status=403)
    login(request,user);return redirect('/')
def role_for(user):return Profile.objects.filter(user=user).values_list('role',flat=True).first() or 'customer'
@require_http_methods(['GET','POST'])
def register(request):
    if request.method=='GET':return render(request,'clinic/register.html')
    username=request.POST.get('username','').strip();password=request.POST.get('password','');name=request.POST.get('name','').strip()
    if len(username)<3 or len(name)<2:return render(request,'clinic/register.html',{'error':'Enter valid details'},status=400)
    try:
        with transaction.atomic():
            validate_password(password)
            u=User.objects.create_user(username=username,password=password,first_name=name)
            Profile.objects.create(user=u,role='customer');Customer.objects.create(user=u,name=name)
    except (ValueError,IntegrityError,ValidationError) as exc:return render(request,'clinic/register.html',{'error':str(exc)[:100]},status=400)
    login(request,u);return redirect('/')
@require_http_methods(['POST'])
def signout(request):logout(request);return redirect('/')
@require_http_methods(['GET','POST'])
def profile(request):
    if denied:=gate(request,'customer'):return denied
    c=Customer.objects.get(user=request.user)
    if request.method=='POST':
        d=payload(request);c.name=str(d.get('name','')).strip()[:100];c.phone=str(d.get('phone','')).strip()[:25]
        if len(c.name)<2:return JsonResponse({'error':'Name required'},status=400)
        c.save();log(request,'profile_updated',c)
    return JsonResponse({'id':c.pk,'name':c.name,'phone':c.phone,'email':c.email})
@require_http_methods(['GET','POST'])
def slots(request):
    if request.method=='POST':
        if denied:=gate(request,'owner'):return denied
        def write():
            d=payload(request);dt=parse_datetime(d['starts_at']);cap=int(d['capacity'])
            if not dt or not timezone.is_aware(dt) or dt<=timezone.now() or cap<1 or cap>20:raise services.WorkflowError('Invalid future slot')
            slot,created=ScheduleSlot.objects.get_or_create(starts_at=dt,defaults={'capacity':cap})
            if not created:
                if cap<slot.reserved:raise services.WorkflowError('Below booked capacity')
                slot.capacity=cap;slot.save(update_fields=['capacity'])
            log(request,'slot_configured',slot);return JsonResponse({'id':slot.pk})
        return respond(write)
    rows=ScheduleSlot.objects.filter(starts_at__gte=timezone.now(),starts_at__lte=timezone.now()+timedelta(days=90)).order_by('starts_at')
    return JsonResponse({'slots':[{'id':s.pk,'starts_at':s.starts_at.isoformat(),'available':s.capacity-s.reserved} for s in rows]})
@require_http_methods(['GET','POST'])
def appointments(request):
    if denied:=gate(request,'customer','staff','owner','optometrist'):return denied
    if request.method=='POST':
        if denied:=gate(request,'customer','staff','owner'):return denied
        def write():
            d=payload(request);c=Customer.objects.get(user=request.user) if role(request)=='customer' else Customer.objects.get(pk=int(d['customer_id']))
            slot=ScheduleSlot.objects.get(pk=int(d['slot_id']))
            a=services.book(request.user,c,slot.starts_at,str(d.get('purpose','Eye examination'))[:80]);return JsonResponse({'id':a.pk,'status':a.status},status=201)
        return respond(write)
    q=Appointment.objects.select_related('slot','customer').order_by('-slot__starts_at')[:100]
    if role(request)=='customer':q=q.filter(customer__user=request.user)
    return JsonResponse({'appointments':[{'id':a.pk,'customer_id':a.customer_id,'name':a.customer.name if role(request)!='customer' else None,'starts_at':a.slot.starts_at.isoformat(),'status':a.status,'purpose':a.purpose,'history':[{'action':e.action,'old_status':e.old_status,'new_status':e.new_status,'created_at':e.created_at.isoformat()} for e in a.events.order_by('-created_at')[:20]]} for a in q]})
@require_http_methods(['POST'])
def appointment_detail(request,pk):
    if denied:=gate(request,'customer','staff','owner'):return denied
    def write():
        d=payload(request);a=Appointment.objects.get(pk=pk)
        if role(request)=='customer' and (a.customer.user_id!=request.user.pk or a.status!='requested' or d.get('status') not in (None,'canceled')):return JsonResponse({'error':'Not permitted'},status=403)
        if d.get('slot_id'):
            slot=ScheduleSlot.objects.get(pk=int(d['slot_id']));a=services.change_appointment(request.user,pk,new_slot=slot.pk)
        else:a=services.change_appointment(request.user,pk,status=d.get('status'))
        return JsonResponse({'id':a.pk,'status':a.status})
    return respond(write)
@require_http_methods(['GET','POST'])
def customers(request):
    if denied:=gate(request,'staff','owner','optometrist'):return denied
    if request.method=='POST':
        if denied:=gate(request,'staff','owner'):return denied
        def write():
            d=payload(request);c=Customer.objects.get(pk=int(d['id'])) if d.get('id') else Customer()
            c.name=str(d['name']).strip()[:100];c.phone=str(d.get('phone','')).strip()[:25]
            if len(c.name)<2:raise services.WorkflowError('Name required')
            c.save();log(request,'customer_saved',c);return JsonResponse({'id':c.pk})
        return respond(write)
    q=Customer.objects.filter(name__icontains=request.GET.get('q','')[:80])[:100]
    return JsonResponse({'customers':[{'id':c.pk,'name':c.name,'phone':c.phone} for c in q]})
@require_http_methods(['GET','POST'])
def prescriptions(request):
    if denied:=gate(request,'optometrist'):return denied
    if request.method=='POST':
        def write():
            d=payload(request);a=Appointment.objects.get(pk=int(d['appointment_id']))
            if a.status not in ('in_progress','completed'):raise services.WorkflowError('Visit not started')
            values={}
            for k in ('od_sphere','od_cylinder','os_sphere','os_cylinder'):
                v=Decimal(str(d[k]));
                if abs(v)>30 or v*4!=int(v*4):raise services.WorkflowError('Invalid diopter')
                values[k]=v
            for k in ('od_axis','os_axis'):
                v=int(d[k]);
                if v<0 or v>180:raise services.WorkflowError('Invalid axis')
                values[k]=v
            pd=Decimal(str(d['pd_mm']));
            if not 20<=pd<=90:raise services.WorkflowError('Invalid PD')
            values['pd_mm']=pd
            if d.get('add_power') not in (None,''):
                add=Decimal(str(d['add_power']))
                if add<0 or add>10 or add*4!=int(add*4):raise services.WorkflowError('Invalid ADD')
                values['add_power']=add
            with transaction.atomic():
                p,_=Prescription.objects.update_or_create(appointment=a,defaults={'customer':a.customer,'optometrist':request.user,**values})
                log(request,'prescription_saved',p)
            return JsonResponse({'id':p.pk,'reference':f'RX-{a.pk}'})
        return respond(write)
    return JsonResponse({'prescriptions':[{'id':p.pk,'appointment_id':p.appointment_id,'customer_id':p.customer_id,'od_sphere':str(p.od_sphere),'os_sphere':str(p.os_sphere)} for p in Prescription.objects.select_related('customer').order_by('-updated_at')[:100]]})
@require_http_methods(['GET','POST'])
def products(request):
    if request.method=='POST':
        if denied:=gate(request,'staff','owner'):return denied
        def write():
            d=payload(request)
            if d.get('action')=='parameters':
                if role(request)!='owner':return JsonResponse({'error':'Owner access required'},status=403)
                p=Product.objects.get(pk=int(d['id']))
                lead=int(d['lead_days']);safety=int(d['safety_stock']);target=int(d['target_days']);stockout=int(d.get('stockout_days',0));history=parse_date(d['history_start']) if d.get('history_start') else None
                if not 0<=lead<=180 or not 0<=safety<=100000 or not 1<=target<=180 or not 0<=stockout<=30 or history and history>timezone.localdate():raise services.WorkflowError('Invalid product parameters')
                p.lead_days=lead;p.safety_stock=safety;p.target_days=target;p.stockout_days=stockout;p.history_start=history;p.save();log(request,'product_parameters_updated',p);return JsonResponse({'id':p.pk})
            price=int(d['price']);
            if price<0:raise services.WorkflowError('Invalid price')
            p=Product.objects.create(sku=str(d['sku']).strip().upper()[:32],name=str(d['name']).strip()[:100],category=str(d['category'])[:30],variant=str(d.get('variant','Standard'))[:60],requires_prescription=bool(d.get('requires_prescription')),price=price)
            log(request,'product_created',p);return JsonResponse({'id':p.pk},status=201)
        return respond(write)
    internal=role(request) in ('staff','owner')
    return JsonResponse({'products':[{'id':p.pk,'sku':p.sku,'name':p.name,'variant':p.variant,'price':p.price,'available':p.available if internal else p.available>0,'on_hand':p.on_hand if internal else None,'reserved':p.reserved if internal else None} for p in Product.objects.all()[:200]]})
@require_http_methods(['POST'])
def stock(request,pk):
    if denied:=gate(request,'staff','owner'):return denied
    def write():
        d=payload(request);services.adjust_stock(request.user,pk,int(d['quantity']),d['kind'],str(d['note'])[:160]);return JsonResponse({'ok':True})
    return respond(write)
@require_http_methods(['GET','POST'])
def orders(request):
    if denied:=gate(request,'customer','staff','owner'):return denied
    if request.method=='POST':
        if denied:=gate(request,'staff','owner'):return denied
        def write():
            d=payload(request);c=Customer.objects.get(pk=int(d['customer_id']))
            a=Appointment.objects.get(pk=int(d['appointment_id'])) if d.get('appointment_id') else None
            p=Prescription.objects.get(pk=int(d['prescription_id'])) if d.get('prescription_id') else None
            o=services.create_order(request.user,c,a,p,d['items']);return JsonResponse({'id':o.pk,'total':o.total},status=201)
        return respond(write)
    q=OpticalOrder.objects.order_by('-created_at')[:100]
    if role(request)=='customer':q=q.filter(customer__user=request.user)
    return JsonResponse({'orders':[{'id':o.pk,'customer_id':o.customer_id,'status':o.status,'total':o.total,'paid':o.paid,'items':[{'sku':i.product.sku,'quantity':i.quantity,'unit_price':i.unit_price} for i in o.items.select_related('product')]} for o in q]})
@require_http_methods(['POST'])
def order_detail(request,pk):
    if denied:=gate(request,'staff','owner'):return denied
    def write():
        d=payload(request)
        if d.get('action')=='payment':services.pay(request.user,pk,int(d['amount']),str(d.get('method','cash')))
        else:services.transition_order(request.user,pk,str(d['status']))
        return JsonResponse({'ok':True})
    return respond(write)
@require_http_methods(['GET'])
def reports(request):
    if denied:=gate(request,'staff','owner'):return denied
    start=parse_date(request.GET.get('from',''));end=parse_date(request.GET.get('to',''))
    if not start or not end or start>end or (end-start).days>366:return JsonResponse({'error':'Invalid date range'},status=400)
    sales=Sale.objects.filter(posted_at__date__range=(start,end));movements=StockMovement.objects.filter(created_at__date__range=(start,end))
    gross=sales.aggregate(total=Sum('total'))['total'] or 0
    returned=sales.filter(order__status__in=('returned','returned_unstocked')).aggregate(total=Sum('total'))['total'] or 0
    return JsonResponse({'released_orders':sales.count(),'gross_sales':gross,'returned_value':returned,'net_after_returns':gross-returned,'movements':[{'sku':m.product.sku,'kind':m.kind,'quantity':m.quantity,'created_at':m.created_at.isoformat()} for m in movements.select_related('product')[:1000]],'stock':[{'sku':p.sku,'on_hand':p.on_hand,'reserved':p.reserved,'available':p.available} for p in Product.objects.all()]})
@require_http_methods(['GET','POST'])
def rules(request):
    if denied:=gate(request,'owner'):return denied
    if request.method=='POST':
        def write():
            d=payload(request);min_days=int(d['min_history_days']);fast=int(d['fast_velocity']);slow=int(d['slow_velocity'])
            if not 7<=min_days<=30 or fast<=slow or slow<0:raise services.WorkflowError('Invalid thresholds')
            current=RuleConfig.objects.order_by('-version').first();v=current.version+1 if current else 1
            c=RuleConfig.objects.create(version=v,min_history_days=min_days,fast_velocity=fast,slow_velocity=slow)
            log(request,'rule_updated',c);return JsonResponse({'version':v})
        return respond(write)
    c=RuleConfig.objects.order_by('-version').first()
    return JsonResponse({'config':{'version':c.version,'min_history_days':c.min_history_days,'fast_velocity':c.fast_velocity,'slow_velocity':c.slow_velocity} if c else None})
@require_http_methods(['GET','POST'])
def recommendations(request):
    if denied:=gate(request,'owner'):return denied
    if request.method=='POST':return respond(lambda: JsonResponse({'count':len(services.generate_recommendations(request.user))}))
    return JsonResponse({'recommendations':[{'id':r.pk,'sku':r.product.sku,'priority':r.priority,'movement':r.movement,'quantity':r.suggested_quantity,'reason':r.reason,'inputs':r.inputs,'version':r.rule_version,'decision':r.decision} for r in Recommendation.objects.select_related('product').order_by('-created_at')[:100]]})
@require_http_methods(['POST'])
def recommendation_detail(request,pk):
    if denied:=gate(request,'owner'):return denied
    def write():
        d=payload(request);decision=str(d['decision']);reason=str(d.get('reason','')).strip()[:240]
        if decision not in ('accepted','rejected','overridden') or decision!='accepted' and not reason:raise services.WorkflowError('Decision reason required')
        with transaction.atomic():
            r=Recommendation.objects.select_for_update().get(pk=pk)
            if r.decision!='pending':raise services.WorkflowError('Already decided')
            r.decision=decision;r.decision_reason=reason;r.save(update_fields=['decision','decision_reason']);log(request,'recommendation_'+decision,r)
        return JsonResponse({'ok':True})
    return respond(write)
@require_http_methods(['GET'])
def gemini_summary(request):
    if denied:=gate(request,'owner'):return denied
    import os,urllib.request,urllib.error
    key=os.environ.get('GEMINI_API_KEY','')
    if not key:return JsonResponse({'error':'Gemini not configured; rule recommendations remain available'},status=503)
    rows=Recommendation.objects.select_related('product').order_by('-created_at')[:30]
    aggregates=[{'sku':r.product.sku,'priority':r.priority,'movement':r.movement,'quantity':r.suggested_quantity,'reason':r.reason} for r in rows]
    if not aggregates:return JsonResponse({'error':'Evaluate inventory rules first'},status=409)
    prompt='Explain only these precomputed inventory rules briefly in Filipino. Do not recalculate, invent quantities, make clinical advice or authorize purchases. '+json.dumps(aggregates)
    url='https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent'
    body=json.dumps({'contents':[{'parts':[{'text':prompt}]}],'generationConfig':{'temperature':0.2,'maxOutputTokens':250}}).encode()
    try:
        req=urllib.request.Request(url,data=body,headers={'Content-Type':'application/json','x-goog-api-key':key})
        with urllib.request.urlopen(req,timeout=8) as response:result=json.load(response)
        return JsonResponse({'summary':result['candidates'][0]['content']['parts'][0]['text']})
    except (urllib.error.URLError,KeyError,IndexError,ValueError):
        return JsonResponse({'error':'Gemini unavailable; deterministic results remain available'},status=503)
