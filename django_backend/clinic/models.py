from django.conf import settings
from django.db import models
from django.db.models import F,Q

class Profile(models.Model):
    user=models.OneToOneField(settings.AUTH_USER_MODEL,on_delete=models.CASCADE,related_name='clinic_profile')
    role=models.CharField(max_length=15,choices=[(x,x) for x in ('customer','staff','optometrist','owner')],default='customer')

class Customer(models.Model):
    user=models.OneToOneField(settings.AUTH_USER_MODEL,null=True,blank=True,on_delete=models.SET_NULL)
    name=models.CharField(max_length=100)
    email=models.EmailField(blank=True)
    phone=models.CharField(max_length=25,blank=True)
    updated_at=models.DateTimeField(auto_now=True)

class ScheduleSlot(models.Model):
    starts_at=models.DateTimeField(unique=True)
    capacity=models.PositiveSmallIntegerField(default=1)
    reserved=models.PositiveSmallIntegerField(default=0)
    class Meta:
        constraints=[models.CheckConstraint(condition=Q(reserved__lte=F('capacity')),name='slot_not_overbooked')]

class Appointment(models.Model):
    customer=models.ForeignKey(Customer,on_delete=models.PROTECT,related_name='appointments')
    slot=models.ForeignKey(ScheduleSlot,on_delete=models.PROTECT,related_name='appointments')
    purpose=models.CharField(max_length=80,default='Eye examination')
    status=models.CharField(max_length=15,choices=[(x,x) for x in ('requested','confirmed','in_progress','completed','canceled','no_show')],default='requested')
    created_at=models.DateTimeField(auto_now_add=True)

class Prescription(models.Model):
    appointment=models.OneToOneField(Appointment,on_delete=models.PROTECT)
    customer=models.ForeignKey(Customer,on_delete=models.PROTECT,related_name='prescriptions')
    optometrist=models.ForeignKey(settings.AUTH_USER_MODEL,on_delete=models.PROTECT)
    od_sphere=models.DecimalField(max_digits=5,decimal_places=2)
    od_cylinder=models.DecimalField(max_digits=5,decimal_places=2)
    od_axis=models.PositiveSmallIntegerField()
    os_sphere=models.DecimalField(max_digits=5,decimal_places=2)
    os_cylinder=models.DecimalField(max_digits=5,decimal_places=2)
    os_axis=models.PositiveSmallIntegerField()
    pd_mm=models.DecimalField(max_digits=4,decimal_places=1)
    add_power=models.DecimalField(max_digits=4,decimal_places=2,null=True,blank=True)
    updated_at=models.DateTimeField(auto_now=True)

class Product(models.Model):
    sku=models.CharField(max_length=32,unique=True)
    name=models.CharField(max_length=100)
    category=models.CharField(max_length=30)
    variant=models.CharField(max_length=60,default='Standard')
    requires_prescription=models.BooleanField(default=False)
    price=models.PositiveIntegerField(help_text='Whole PHP')
    on_hand=models.PositiveIntegerField(default=0)
    reserved=models.PositiveIntegerField(default=0)
    lead_days=models.PositiveSmallIntegerField(default=5)
    safety_stock=models.PositiveIntegerField(default=2)
    target_days=models.PositiveSmallIntegerField(default=7)
    history_start=models.DateField(null=True,blank=True)
    stockout_days=models.PositiveSmallIntegerField(default=0)
    class Meta:
        constraints=[models.CheckConstraint(condition=Q(reserved__lte=F('on_hand')),name='stock_reservation_safe')]
    @property
    def available(self):return self.on_hand-self.reserved

class OpticalOrder(models.Model):
    customer=models.ForeignKey(Customer,on_delete=models.PROTECT,related_name='orders')
    appointment=models.ForeignKey(Appointment,null=True,blank=True,on_delete=models.PROTECT)
    prescription=models.ForeignKey(Prescription,null=True,blank=True,on_delete=models.PROTECT)
    status=models.CharField(max_length=20,default='pending_release')
    total=models.PositiveIntegerField(default=0)
    paid=models.PositiveIntegerField(default=0)
    created_at=models.DateTimeField(auto_now_add=True)
    released_at=models.DateTimeField(null=True,blank=True)

class OrderItem(models.Model):
    order=models.ForeignKey(OpticalOrder,on_delete=models.PROTECT,related_name='items')
    product=models.ForeignKey(Product,on_delete=models.PROTECT)
    quantity=models.PositiveSmallIntegerField()
    unit_price=models.PositiveIntegerField()
    reservation_active=models.BooleanField(default=True)
    class Meta:
        constraints=[models.UniqueConstraint(fields=['order','product'],name='distinct_order_product')]

class Payment(models.Model):
    order=models.ForeignKey(OpticalOrder,on_delete=models.PROTECT,related_name='payments')
    amount=models.PositiveIntegerField()
    method=models.CharField(max_length=20)
    created_at=models.DateTimeField(auto_now_add=True)

class Sale(models.Model):
    order=models.OneToOneField(OpticalOrder,on_delete=models.PROTECT)
    total=models.PositiveIntegerField()
    posted_at=models.DateTimeField(auto_now_add=True)

class StockMovement(models.Model):
    product=models.ForeignKey(Product,on_delete=models.PROTECT)
    order=models.ForeignKey(OpticalOrder,null=True,blank=True,on_delete=models.PROTECT)
    kind=models.CharField(max_length=30)
    quantity=models.IntegerField()
    note=models.CharField(max_length=160,blank=True)
    created_at=models.DateTimeField(auto_now_add=True)

class RuleConfig(models.Model):
    version=models.PositiveIntegerField(default=1)
    min_history_days=models.PositiveSmallIntegerField(default=30)
    fast_velocity=models.PositiveIntegerField(default=100,help_text='Hundredths of a unit per day')
    slow_velocity=models.PositiveIntegerField(default=10)
    updated_at=models.DateTimeField(auto_now=True)

class Recommendation(models.Model):
    product=models.ForeignKey(Product,on_delete=models.PROTECT)
    rule_version=models.PositiveIntegerField()
    inputs=models.JSONField()
    priority=models.CharField(max_length=25)
    movement=models.CharField(max_length=15)
    suggested_quantity=models.PositiveIntegerField(null=True)
    reason=models.CharField(max_length=255)
    decision=models.CharField(max_length=15,default='pending')
    decision_reason=models.CharField(max_length=240,blank=True)
    created_at=models.DateTimeField(auto_now_add=True)

class AuditLog(models.Model):
    actor=models.ForeignKey(settings.AUTH_USER_MODEL,null=True,on_delete=models.SET_NULL)
    action=models.CharField(max_length=50)
    record_type=models.CharField(max_length=30)
    record_id=models.CharField(max_length=40)
    created_at=models.DateTimeField(auto_now_add=True)

class AppointmentEvent(models.Model):
    appointment=models.ForeignKey(Appointment,on_delete=models.PROTECT,related_name='events')
    actor=models.ForeignKey(settings.AUTH_USER_MODEL,null=True,on_delete=models.SET_NULL)
    action=models.CharField(max_length=30)
    old_status=models.CharField(max_length=15,blank=True)
    new_status=models.CharField(max_length=15,blank=True)
    old_slot=models.DateTimeField(null=True)
    new_slot=models.DateTimeField(null=True)
    created_at=models.DateTimeField(auto_now_add=True)

class InventoryAIReview(models.Model):
    actor=models.ForeignKey(settings.AUTH_USER_MODEL,null=True,on_delete=models.SET_NULL)
    model_name=models.CharField(max_length=80)
    input_hash=models.CharField(max_length=64)
    input_snapshot=models.JSONField()
    output=models.JSONField()
    created_at=models.DateTimeField(auto_now_add=True)

class DemandModel(models.Model):
    product=models.OneToOneField(Product,on_delete=models.PROTECT,related_name='demand_model')
    version=models.PositiveIntegerField(default=1)
    trained_until=models.DateField()
    smoothing_weight=models.DecimalField(max_digits=3,decimal_places=2)
    predicted_weekly_units=models.DecimalField(max_digits=9,decimal_places=2)
    validation_mae=models.DecimalField(max_digits=9,decimal_places=2)
    observed_weeks=models.PositiveSmallIntegerField()
    trained_at=models.DateTimeField(auto_now=True)

class AIFeedback(models.Model):
    review=models.ForeignKey(InventoryAIReview,on_delete=models.PROTECT,related_name='feedback')
    product=models.ForeignKey(Product,on_delete=models.PROTECT)
    actor=models.ForeignKey(settings.AUTH_USER_MODEL,on_delete=models.PROTECT)
    corrected_trend=models.CharField(max_length=10,choices=[(x,x) for x in ('rising','stable','falling','unclear')])
    reason=models.CharField(max_length=240)
    created_at=models.DateTimeField(auto_now_add=True)
    class Meta:
        constraints=[models.UniqueConstraint(fields=['review','product'],name='one_owner_feedback_per_sku_review')]
