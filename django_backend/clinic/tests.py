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
        services.transition_order(self.staff,o.pk,'returned')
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
