from django.contrib import admin
from .models import Profile,Customer,ScheduleSlot,Appointment,AppointmentEvent,Prescription,Product,OpticalOrder,OrderItem,Payment,Sale,StockMovement,RuleConfig,Recommendation,AuditLog
for model in (Profile,Customer,ScheduleSlot,Appointment,AppointmentEvent,Prescription,Product,OpticalOrder,OrderItem,Payment,Sale,StockMovement,RuleConfig,Recommendation,AuditLog):
    admin.site.register(model)
