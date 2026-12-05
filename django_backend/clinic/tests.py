from datetime import timedelta
from django.test import TestCase,Client
from django.contrib.auth.models import User
from django.utils import timezone
from django.db import IntegrityError
from .models import Profile,Customer,ScheduleSlot,Product,Prescription,OpticalOrder,Sale,StockMovement,RuleConfig,Recommendation
from . import services

class WorkflowTests(TestCase):
    def setUp(self):
        self.owner=User.objects.create_user('owner',password='safe-test-password-123')
        self.staff=User.objects.create_user('staff',password='safe-test-password-123')
        self.opt=User.objects.create_user('opt',password='safe-test-password-123')
        self.user=User.objects.create_user('customer',password='safe-test-password-123')
        for user,role in [(self.owner,'owner'),(self.staff,'staff'),(self.opt,'optometrist'),(self.user,'customer')]:Profile.objects.create(user=user,role=role)
        self.customer=Customer.objects.create(user=self.user,name='Synthetic Patient')
        self.slot=ScheduleSlot.objects.create(starts_at=timezone.now()+timedelta(days=1),capacity=1)
        self.frame=Product.objects.create(sku='FR-A',name='Synthetic Frame',category='Frames',price=1000,on_hand=5)
        self.lens=Product.objects.create(sku='LN-A',name='Synthetic Lens',category='Lenses',price=2000,on_hand=3,requires_prescription=True)
    def test_capacity_and_order_lifecycle(self):
        a=services.book(self.user,self.customer,self.slot.starts_at,'Eye examination')
        with self.assertRaises(services.WorkflowError):services.book(self.user,self.customer,self.slot.starts_at,'Eye examination')
        services.change_appointment(self.staff,a.pk,status='confirmed')
        services.change_appointment(self.staff,a.pk,status='in_progress')
        a.refresh_from_db()
        rx=Prescription.objects.create(appointment=a,customer=self.customer,optometrist=self.opt,od_sphere=0,od_cylinder=0,od_axis=0,os_sphere=0,os_cylinder=0,os_axis=0,pd_mm=60)
        o=services.create_order(self.staff,self.customer,a,rx,[{'product_id':self.frame.pk,'quantity':2},{'product_id':self.lens.pk,'quantity':1}])
        self.assertEqual(o.total,4000)
        self.frame.refresh_from_db();self.assertEqual((self.frame.on_hand,self.frame.reserved),(5,2))
        with self.assertRaises(services.WorkflowError):services.transition_order(self.staff,o.pk,'released')
        services.pay(self.staff,o.pk,1000,'cash');services.pay(self.staff,o.pk,3000,'cash')
        services.transition_order(self.staff,o.pk,'released')
        self.frame.refresh_from_db();self.assertEqual((self.frame.on_hand,self.frame.reserved),(3,0))
        with self.assertRaises(services.WorkflowError):services.transition_order(self.staff,o.pk,'released')
        self.assertEqual(Sale.objects.filter(order=o).count(),1)
        services.transition_order(self.staff,o.pk,'returned','Synthetic authorized return')
        self.frame.refresh_from_db();self.assertEqual(self.frame.on_hand,5)
        self.assertEqual(StockMovement.objects.filter(order=o,kind='saleable_return').count(),2)
    def test_cancel_and_data_quality(self):
        o=services.create_order(self.staff,self.customer,None,None,[{'product_id':self.frame.pk,'quantity':1}])
        services.transition_order(self.staff,o.pk,'canceled')
        self.frame.refresh_from_db();self.assertEqual((self.frame.on_hand,self.frame.reserved),(5,0))
        c=RuleConfig.objects.create(min_history_days=30,fast_velocity=100,slow_velocity=10)
        self.assertEqual(services.evaluate(self.frame,30,c,timezone.localdate())[0],'review_required')
        self.frame.history_start=timezone.localdate()-timedelta(days=40);self.frame.on_hand=5;self.frame.reserved=0
        self.assertEqual(services.evaluate(self.frame,30,c,timezone.localdate())[0],'high')
    def test_role_and_customer_isolation(self):
        self.client.force_login(self.staff)
        r=self.client.post('/api/prescriptions/',data='{}',content_type='application/json');self.assertEqual(r.status_code,403)
        self.client.force_login(self.user)
        self.assertEqual(self.client.get('/api/customers/').status_code,403)
        self.assertEqual(self.client.get('/api/recommendations/').status_code,403)
        a=services.book(self.user,self.customer,self.slot.starts_at,'Eye examination')
        other=User.objects.create_user('other',password='safe-test-password-123');Profile.objects.create(user=other,role='customer');Customer.objects.create(user=other,name='Another')
        self.client.force_login(other)
        self.assertEqual(self.client.post(f'/api/appointments/{a.pk}/',data='{"status":"canceled"}',content_type='application/json').status_code,403)

class GeminiTests(WorkflowTests):
    def test_pretrained_model_inference_validation_and_access(self):
        import io,json
        from unittest.mock import patch
        from .gemini import analyze,AIUnavailable
        from .models import InventoryAIReview
        self.client.force_login(self.user)
        self.assertEqual(self.client.post('/api/gemini-summary/',data='{}',content_type='application/json').status_code,403)
        source={'period_start':'2026-11-01','period_end':'2026-11-28','products':[{'sku':'FR-A','weeks':[1,2,3,4],'available':5,'coverage_days':28,'stockout_days':0,'rule_priority':'medium'}]}
        def fake_result(trend,confidence):
            body={'candidates':[{'content':{'parts':[{'text':json.dumps({'patterns':[{'sku':'FR-A','trend':trend,'confidence':confidence,'explanation':'Tumataas ang lingguhang benta.'}]})}]}}]}
            return io.BytesIO(json.dumps(body).encode())
        with patch.dict('os.environ',{'GEMINI_API_KEY':'synthetic-test-key'}),patch('clinic.gemini.snapshot',return_value=source),patch('clinic.gemini.urllib.request.urlopen',return_value=fake_result('rising','medium')):
            saved=analyze(self.owner)
        self.assertEqual(saved.output['patterns'][0]['trend'],'rising')
        self.assertEqual(InventoryAIReview.objects.count(),1)
        source['products'][0]['stockout_days']=2
        with patch.dict('os.environ',{'GEMINI_API_KEY':'synthetic-test-key'}),patch('clinic.gemini.snapshot',return_value=source),patch('clinic.gemini.urllib.request.urlopen',return_value=fake_result('rising','high')):
            with self.assertRaises(AIUnavailable):analyze(self.owner)
        self.assertEqual(InventoryAIReview.objects.count(),1)

class LearningTests(TestCase):
    def setUp(self):
        from datetime import date
        self.owner=User.objects.create_user('learning-owner',password='safe-test-password-123')
        Profile.objects.create(user=self.owner,role='owner')
        self.product=Product.objects.create(sku='LEARN-1',name='Synthetic Frame',category='Frames',price=1000,on_hand=5,history_start=date(2025,1,1))
    def test_retraining_and_holdout(self):
        from datetime import date,timedelta
        from decimal import Decimal
        from unittest.mock import patch
        from .learning import train_one
        from .models import DemandModel
        today=date(2026,12,7)
        first=today-timedelta(weeks=12)
        with patch('clinic.learning.weekly_sales',return_value=(first,[4,4,4,4,5,6,7,8,9,10,11,12])):
            m=train_one(self.product,today)
            self.assertEqual(m.version,1)
            self.assertGreater(m.predicted_weekly_units,Decimal(0))
            self.assertGreaterEqual(m.validation_mae,Decimal(0))
            self.assertEqual(train_one(self.product,today).version,1)
        with patch('clinic.learning.weekly_sales',return_value=(first+timedelta(weeks=1),[4,4,4,5,6,7,8,9,10,11,12,20])):
            changed=train_one(self.product,today+timedelta(weeks=1))
            self.assertEqual(changed.version,2)
            self.assertEqual(DemandModel.objects.count(),1)
            self.assertNotEqual(changed.predicted_weekly_units,m.predicted_weekly_units)
    def test_missing_history_and_owner_feedback(self):
        from datetime import date
        from unittest.mock import patch
        from .learning import train_one
        from .models import InventoryAIReview,AIFeedback
        self.product.history_start=None;self.product.save()
        with patch('clinic.learning.weekly_sales',return_value=(date(2026,9,14),[4]*12)):
            self.assertIsNone(train_one(self.product,date(2026,12,7)))
        review=InventoryAIReview.objects.create(actor=self.owner,model_name='test-model',input_hash='a'*64,input_snapshot={},output={'patterns':[{'sku':'LEARN-1','trend':'stable'}]})
        self.client.force_login(self.owner)
        body='{"sku":"LEARN-1","corrected_trend":"falling","reason":"Verified by owner"}'
        response=self.client.post(f'/api/gemini-summary/{review.pk}/feedback/',data=body,content_type='application/json')
        self.assertEqual(response.status_code,200)
        self.assertEqual(AIFeedback.objects.count(),1)
        self.assertEqual(self.client.post(f'/api/gemini-summary/{review.pk}/feedback/',data=body,content_type='application/json').status_code,409)
    def test_weekly_sales_excludes_returned_orders(self):
        from datetime import date,datetime,timedelta,timezone as dt_timezone
        from .learning import weekly_sales
        from .models import OrderItem,Sale
        customer=Customer.objects.create(name='Synthetic Only')
        end=date(2026,12,7)
        first=end-timedelta(weeks=12)
        for status,units,offset in [('released',3,2),('returned',8,3),('released',2,9)]:
            order=OpticalOrder.objects.create(customer=customer,total=units*1000,paid=units*1000,status=status)
            OrderItem.objects.create(order=order,product=self.product,quantity=units,unit_price=1000,reservation_active=False)
            sale=Sale.objects.create(order=order,total=units*1000)
            Sale.objects.filter(pk=sale.pk).update(posted_at=datetime.combine(first+timedelta(days=offset),datetime.min.time(),dt_timezone.utc))
        observed_first,values=weekly_sales(self.product,end)
        self.assertEqual(observed_first,first)
        self.assertEqual(values[:2],[3,2])
        self.assertEqual(sum(values),5)

class HttpWorkflowTests(TestCase):
    def setUp(self):
        self.owner=User.objects.create_user('owner-http',password='safe-test-password-123')
        self.staff=User.objects.create_user('staff-http',password='safe-test-password-123')
        self.opt=User.objects.create_user('opt-http',password='safe-test-password-123')
        self.first=User.objects.create_user('first-http',password='safe-test-password-123')
        self.second=User.objects.create_user('second-http',password='safe-test-password-123')
        for user,role in [(self.owner,'owner'),(self.staff,'staff'),(self.opt,'optometrist'),(self.first,'customer'),(self.second,'customer')]:Profile.objects.create(user=user,role=role)
        self.c1=Customer.objects.create(user=self.first,name='Synthetic One')
        self.c2=Customer.objects.create(user=self.second,name='Synthetic Two')
        self.slot=ScheduleSlot.objects.create(starts_at=timezone.now()+timedelta(days=1),capacity=1)
        self.next=ScheduleSlot.objects.create(starts_at=timezone.now()+timedelta(days=2),capacity=1)
        self.frame=Product.objects.create(sku='FRAME-HTTP',name='Synthetic Frame',category='Frames',price=1000,on_hand=4)
        self.lens=Product.objects.create(sku='LENS-HTTP',name='Synthetic Lens',category='Lenses',price=2000,on_hand=2,requires_prescription=True)
    def post(self,url,user,data):
        import json
        self.client.force_login(user)
        return self.client.post(url,data=json.dumps(data),content_type='application/json')
    def test_customer_history_is_private_and_slot_lifecycle(self):
        response=self.post('/api/appointments/',self.first,{'slot_id':self.slot.pk,'purpose':'Eye examination'})
        self.assertEqual(response.status_code,201)
        aid=response.json()['id']
        self.client.force_login(self.second)
        self.assertEqual(self.client.get('/api/appointments/').json()['appointments'],[])
        self.assertEqual(self.client.get('/api/orders/').json()['orders'],[])
        self.assertEqual(self.post(f'/api/appointments/{aid}/',self.second,{'status':'canceled'}).status_code,403)
        self.assertEqual(self.post('/api/appointments/',self.second,{'slot_id':self.slot.pk}).status_code,409)
        self.assertEqual(self.post(f'/api/appointments/{aid}/',self.first,{'slot_id':self.next.pk}).status_code,200)
        self.slot.refresh_from_db();self.next.refresh_from_db()
        self.assertEqual((self.slot.reserved,self.next.reserved),(0,1))
        self.assertEqual(self.post(f'/api/appointments/{aid}/',self.first,{'status':'canceled'}).status_code,200)
        self.next.refresh_from_db();self.assertEqual(self.next.reserved,0)
        self.assertEqual(self.post('/api/appointments/',self.second,{'slot_id':self.next.pk}).status_code,201)
    def test_optometrist_order_payment_release_and_report(self):
        a=services.book(self.first,self.c1,self.slot.starts_at,'Eye examination')
        services.change_appointment(self.staff,a.pk,status='confirmed')
        services.change_appointment(self.staff,a.pk,status='in_progress')
        rx_data={'appointment_id':a.pk,'od_sphere':'-1.00','od_cylinder':'-0.25','od_axis':90,'os_sphere':'-0.75','os_cylinder':'0','os_axis':0,'pd_mm':'62.0'}
        self.assertEqual(self.post('/api/prescriptions/',self.staff,rx_data).status_code,403)
        response=self.post('/api/prescriptions/',self.opt,rx_data);self.assertEqual(response.status_code,200)
        rx=response.json()['id']
        body={'customer_id':self.c1.pk,'appointment_id':a.pk,'items':[{'product_id':self.frame.pk,'quantity':1},{'product_id':self.lens.pk,'quantity':1}]}
        self.assertEqual(self.post('/api/orders/',self.staff,body).status_code,409)
        body['prescription_id']=rx
        response=self.post('/api/orders/',self.staff,body);self.assertEqual(response.status_code,201)
        oid=response.json()['id'];self.assertEqual(response.json()['total'],3000)
        self.assertEqual(self.post(f'/api/orders/{oid}/',self.staff,{'action':'payment','amount':3001}).status_code,409)
        self.assertEqual(self.post(f'/api/orders/{oid}/',self.staff,{'action':'payment','amount':3000,'method':'cash'}).status_code,200)
        self.assertEqual(self.post(f'/api/orders/{oid}/',self.staff,{'status':'released'}).status_code,200)
        self.assertEqual(self.post(f'/api/orders/{oid}/',self.staff,{'status':'released'}).status_code,409)
        today=timezone.localdate().isoformat();self.client.force_login(self.owner)
        report=self.client.get('/api/reports/',{'from':today,'to':today}).json()
        self.assertEqual((report['gross_sales'],report['released_orders']),(3000,1))
        self.assertEqual(self.post(f'/api/orders/{oid}/',self.staff,{'status':'returned'}).status_code,409)
        self.assertEqual(self.post(f'/api/orders/{oid}/',self.staff,{'status':'returned','reason':'Synthetic approved return'}).status_code,200)
        self.frame.refresh_from_db();self.assertEqual(self.frame.on_hand,4)
    def test_browser_and_csrf_protection(self):
        from django.test import Client
        self.client.force_login(self.owner)
        page=self.client.get('/');self.assertEqual(page.status_code,200)
        self.assertContains(page,'Stock insights')
        self.assertContains(page,'clinic/app.js')
        csrf_client=Client(enforce_csrf_checks=True,HTTP_HOST='localhost')
        csrf_client.force_login(self.owner)
        self.assertEqual(csrf_client.post('/api/learning/',data='{}',content_type='application/json').status_code,403)
    def test_release_failure_rolls_back_sale_and_stock(self):
        from unittest.mock import patch
        from .models import StockMovement
        o=services.create_order(self.staff,self.c1,None,None,[{'product_id':self.frame.pk,'quantity':1}])
        services.pay(self.staff,o.pk,1000,'cash')
        original=StockMovement.objects.create
        def fail_on_release(*args,**kwargs):
            if kwargs.get('kind')=='released':raise RuntimeError('Synthetic posting failure')
            return original(*args,**kwargs)
        with patch.object(StockMovement.objects,'create',side_effect=fail_on_release):
            with self.assertRaises(RuntimeError):services.transition_order(self.staff,o.pk,'released')
        o.refresh_from_db();self.frame.refresh_from_db()
        self.assertEqual(o.status,'pending_release')
        self.assertEqual((self.frame.on_hand,self.frame.reserved),(4,1))
        self.assertFalse(Sale.objects.filter(order=o).exists())
    def test_stock_receipt_oversell_and_rule_owner_decision(self):
        response=self.post(f'/api/products/{self.frame.pk}/stock/',self.staff,{'kind':'receipt','quantity':5,'note':'Synthetic delivery'})
        self.assertEqual(response.status_code,200)
        self.frame.refresh_from_db();self.assertEqual(self.frame.on_hand,9)
        order={'customer_id':self.c1.pk,'items':[{'product_id':self.frame.pk,'quantity':10}]}
        self.assertEqual(self.post('/api/orders/',self.staff,order).status_code,409)
        self.frame.refresh_from_db();self.assertEqual(self.frame.reserved,0)
        self.assertEqual(self.post('/api/rules/',self.staff,{'min_history_days':30,'fast_velocity':100,'slow_velocity':10}).status_code,403)
        self.assertEqual(self.post('/api/rules/',self.owner,{'min_history_days':30,'fast_velocity':100,'slow_velocity':10}).status_code,200)
        result=self.post('/api/recommendations/',self.owner,{})
        self.assertEqual(result.status_code,200)
        self.client.force_login(self.owner)
        row=next(r for r in self.client.get('/api/recommendations/').json()['recommendations'] if r['sku']==self.frame.sku)
        self.assertEqual(row['priority'],'review_required')
        self.assertIsNone(row['quantity'])
        self.assertEqual(self.post(f"/api/recommendations/{row['id']}/",self.owner,{'decision':'overridden','reason':'Synthetic owner review'}).status_code,200)
        self.assertEqual(self.post(f"/api/recommendations/{row['id']}/",self.owner,{'decision':'accepted'}).status_code,409)
