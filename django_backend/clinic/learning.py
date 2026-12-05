"""Small auditable per-SKU adaptive demand model, trained on completed weekly sales."""
from datetime import timedelta
from decimal import Decimal
from django.db import transaction
from django.db.models import Sum
from django.db.models.functions import TruncDate
from django.utils import timezone
from .models import Product,OrderItem,DemandModel,AuditLog

WEIGHTS=(Decimal('0.20'),Decimal('0.50'),Decimal('0.80'))
MIN_WEEKS=12

def weekly_sales(product,end):
    """12 complete Monday–Sunday weeks ending before the current week."""
    first=end-timedelta(weeks=MIN_WEEKS)
    rows=(OrderItem.objects.filter(product=product,order__sale__posted_at__date__gte=first,
        order__sale__posted_at__date__lt=end,order__status='released')
        .annotate(day=TruncDate('order__sale__posted_at')).values('day').annotate(units=Sum('quantity')))
    data=[0]*MIN_WEEKS
    for row in rows:
        if row['day'] is not None:
            i=(row['day']-first).days//7
            if 0<=i<MIN_WEEKS:data[i]+=row['units']
    return first,data

def predict(values,weight):
    state=Decimal(values[0])
    for value in values[1:]:state=weight*Decimal(value)+(1-weight)*state
    return max(Decimal(0),state)

def train_one(product,today=None):
    today=today or timezone.localdate()
    end=today-timedelta(days=today.weekday())
    first,values=weekly_sales(product,end)
    # Missing history, stockout, and entirely zero demand cannot be treated as observed true demand.
    if not product.history_start or product.history_start>first or product.stockout_days or not any(values):
        return None
    # Select hyperparameter using weeks 5–10 only; leave the last two weeks untouched.
    def mae(weight,indices):
        errors=[abs(predict(values[:i],weight)-Decimal(values[i])) for i in indices]
        return sum(errors)/len(errors)
    weight=min(WEIGHTS,key=lambda w:(mae(w,range(4,10)),w))
    validation=mae(weight,range(10,12))
    estimated=predict(values,weight)
    with transaction.atomic():
        old=DemandModel.objects.select_for_update().filter(product=product).first()
        if old and old.trained_until==end:return old
        version=old.version+1 if old else 1
        if old:
            old.version=version;old.trained_until=end;old.smoothing_weight=weight
            old.predicted_weekly_units=estimated;old.validation_mae=validation;old.observed_weeks=MIN_WEEKS
            old.save();saved=old
        else:
            saved=DemandModel.objects.create(product=product,version=version,trained_until=end,
                smoothing_weight=weight,predicted_weekly_units=estimated,validation_mae=validation,observed_weeks=MIN_WEEKS)
        AuditLog.objects.create(action='demand_model_trained',record_type='DemandModel',record_id=str(saved.pk))
    return saved

def train_all(today=None):
    return [x for p in Product.objects.order_by('sku') if (x:=train_one(p,today))]
