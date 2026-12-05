from django.contrib import admin
from .models import Profile,Customer,ScheduleSlot,Appointment,AppointmentEvent,Prescription,Product,OpticalOrder,OrderItem,Payment,Sale,StockMovement,RuleConfig,Recommendation,AuditLog,DemandModel,AIFeedback,InventoryAIReview
for model in (Profile,Customer,ScheduleSlot,Appointment,AppointmentEvent,Prescription,Product,OpticalOrder,OrderItem,Payment,Sale,StockMovement,RuleConfig,Recommendation,AuditLog,DemandModel,AIFeedback,InventoryAIReview):
    admin.site.register(model)
